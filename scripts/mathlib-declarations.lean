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
    let bodyKind := match info with | .thmInfo _ => "proof" | _ => "unspecified"
    output.putStrLn (Json.compress (Json.mkObj [
      ("record", toJson "declaration"), ("id", toJson name.toString),
      ("module", toJson moduleNames[idx.toNat]!.toString),
      ("kind", toJson (declarationKind env name info)),
      ("statement", toJson signature), ("docstring", toJson doc),
      ("line", toJson (range.map (·.range.pos.line))),
      ("generated", toJson (range.isNone || name.isInternalDetail)),
      ("statementDependencies", toJson (expressionConstants info.type)),
      ("bodyDependencies", toJson (value.map expressionConstants |>.getD #[])),
      ("bodyKind", toJson bodyKind)]))
    count := count + 1
    if count % 10000 == 0 then IO.eprintln s!"Exported {count}/{sorted.size} declarations"
  output.flush
  return 0
