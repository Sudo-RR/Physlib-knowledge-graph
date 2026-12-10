FROM node:24-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends git curl ca-certificates python3 libgmp10 zstd && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://github.com/leanprover/elan/releases/download/v4.5.0/elan-x86_64-unknown-linux-gnu.tar.gz -o /tmp/elan.tar.gz && echo '797beeb1244d07a6887942f85b32b5c03339c5a69adbb24ffa6ca747eb6bd5e4  /tmp/elan.tar.gz' | sha256sum -c - && tar -xzf /tmp/elan.tar.gz -C /tmp && /tmp/elan-init -y --default-toolchain none && mv /root/.elan /opt/elan && chmod -R a+rX /opt/elan && rm /tmp/elan*
ENV ELAN_HOME=/work/elan HOME=/work/home TMPDIR=/work/tmp PATH=/opt/elan/bin:$PATH
USER 1000:1000
WORKDIR /work
ENTRYPOINT ["python3", "/city/tools/graph_worker.py"]
