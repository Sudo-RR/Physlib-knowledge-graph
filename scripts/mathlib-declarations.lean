import Lean

/-!
Export kernel declarations and direct expression references from compiled modules as NDJSON.
Unlike a source regex, this includes elaborated names, implicit arguments and theorem proofs.
The requested module list is exact; imported external constants remain dependency target names.
-/

open Lean

def expressionConstants (e : Expr) : Array String := Id.run do
  let names := e.foldConsts (init := ({} : NameSet)) fun name names => names.insert name
  return (names.toArray.qsort Name.lt).map Name.toString

def declarationKind (env : Environment) (name : Name) (info : ConstantInfo) : String :=
  if Meta.isInstanceCore env name then "instance"
  else if isClass env name then "class"
  else match info with
    | .thmInfo _ => "theorem"
    | .inductInfo _ => if isStructure env name then "structure" else "other"
    | .defnInfo _ | .opaqueInfo _ => "definition"
    | _ => "other"

def declarationSignature (env : Environment) (name : Name) : IO (Option String) := do
  let context : Core.Context := { fileName := "", fileMap := default, maxHeartbeats := 0 }
  try
    let (signature, _) ← (Meta.MetaM.run' (PrettyPrinter.ppSignature name)).toIO context { env }
    return some (toString signature.fmt)
  catch _ => return none

def constantKind : ConstantInfo → String
  | .axiomInfo _ => "axiom"
  | .defnInfo _ => "definition"
  | .thmInfo _ => "theorem"
  | .opaqueInfo _ => "opaque"
  | .quotInfo _ => "quotient"
  | .inductInfo _ => "inductive"
  | .ctorInfo _ => "constructor"
  | .recInfo _ => "recursor"

def dependencyTargets (env : Environment) (modules : Array Name) (names : Array Name) : Json :=
  toJson <| names.map fun name => Json.mkObj [
    ("id", toJson name.toString),
    ("module", toJson ((env.getModuleIdxFor? name).map fun i => modules[i.toNat]!.toString)),
    ("resolved", toJson (env.find? name).isSome)]

/-- Empty umbrella modules need coverage records but no imported environment. Inspect all serialized
levels so private constants cannot be mistaken for an empty module. Regions live until process exit,
bounded by the requested batch. -/
def moduleHasConstants (name : Name) : IO Bool := do
  let file ← findOLean name
  let server := OLeanLevel.server.adjustFileName file
  let priv := OLeanLevel.private.adjustFileName file
  let files ← if (← server.pathExists) && (← priv.pathExists) then
    pure #[file, server, priv] else pure #[file]
  let parts ← readModuleDataParts files
  return parts.any fun part => !part.1.constants.isEmpty

unsafe def main (args : List String) : IO UInt32 := do
  let [listFile, outputFile] := args | do
    IO.eprintln "usage: lean --run mathlib-declarations.lean <modules.txt> <output.ndjson>"
    return 1
  let requested := (← IO.FS.readFile listFile).splitOn "\n" |>.map String.trimAscii
    |>.map (·.toString) |>.filter (· != "")
  if requested.isEmpty then throw (IO.userError "Empty module selection")
  initSearchPath (← findSysroot)
  enableInitializersExecution
  let mut nonempty : Array String := #[]
  for name in requested do
    if requested.length > 512 || (← moduleHasConstants name.toName) then
      nonempty := nonempty.push name
  let env ← importModules (nonempty.map fun m => { module := m.toName }) {}
    (loadExts := true) (level := .private)
  let moduleNames := env.header.moduleNames
  let selected := requested.foldl (fun set name => set.insert name.toName) ({} : NameSet)
  let names := env.constants.fold (init := #[]) fun acc name info =>
    match env.getModuleIdxFor? name with
    | some idx => if selected.contains moduleNames[idx.toNat]! then acc.push (name, info) else acc
    | none => acc
  let output ← IO.FS.Handle.mk outputFile .write
  for moduleName in requested do
    output.putStrLn (Json.compress (Json.mkObj [
      ("record", toJson "module"), ("module", toJson moduleName), ("lean", toJson Lean.versionString)]))
  let sorted := names.qsort fun a b => Name.lt a.1 b.1
  IO.eprintln s!"Exporting {sorted.size} kernel declarations from {requested.length} modules"
  let mut count := 0
  for (name, info) in sorted do
    let some idx := env.getModuleIdxFor? name | continue
    let range := declRangeExt.find? (level := .exported) env name <|>
      declRangeExt.find? (level := .server) env name
    let signature ← declarationSignature env name
    let doc ← findDocString? env name
    let value := info.value? (allowOpaque := true)
    let typeNames := info.type.getUsedConstants.qsort Name.lt
    let valueNames := (value.map Expr.getUsedConstants |>.getD #[]).qsort Name.lt
    let targetSet := (typeNames ++ valueNames).foldl (fun s n => s.insert n) ({} : NameSet)
    let bodyKind := match info with | .thmInfo _ => "proof" | _ => "unspecified"
    let sourceRange := range.map fun r => Json.mkObj [
      ("line", toJson r.range.pos.line), ("column", toJson r.range.pos.column),
      ("endLine", toJson r.range.endPos.line), ("endColumn", toJson r.range.endPos.column)]
    output.putStrLn (Json.compress (Json.mkObj [
      ("record", toJson "declaration"), ("id", toJson name.toString),
      ("module", toJson moduleNames[idx.toNat]!.toString),
      ("kind", toJson (declarationKind env name info)),
      ("upstreamKind", toJson (constantKind info)),
      ("namespace", toJson name.getPrefix.toString),
      ("userNamespace", toJson (privateToUserName name).getPrefix.toString),
      ("private", toJson (isPrivateName name)),
      ("statement", toJson signature), ("docstring", toJson doc),
      ("line", toJson (range.map (·.range.pos.line))),
      ("sourceRange", toJson sourceRange),
      ("generated", toJson (range.isNone || (privateToUserName name).isInternalDetail)),
      ("generatedIndicatorMethod", toJson "exact-range-or-internal-user-name"),
      ("valueAvailable", toJson value.isSome),
      ("statementDependencies", toJson (typeNames.map Name.toString)),
      ("bodyDependencies", toJson (valueNames.map Name.toString)),
      ("referenceTargets", dependencyTargets env moduleNames (targetSet.toArray.qsort Name.lt)),
      ("bodyKind", toJson bodyKind)]))
    count := count + 1
    if count % 10000 == 0 then IO.eprintln s!"Exported {count}/{sorted.size} declarations"
  output.flush
  return 0
