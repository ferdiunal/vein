#!/bin/bash
# Run the Blood suite, including V8, without installing the toolchain on the host.
set -euo pipefail
cd "$(dirname "$0")/.."

docker build --platform linux/amd64 -t vein-tests:local - <<'DOCKERFILE'
FROM registry.fedoraproject.org/fedora:43
RUN dnf -y --setopt=install_weak_deps=False install \
        clang gcc-c++ openssl-devel nodejs24 v8-13.6-devel python3 tar gzip \
    && dnf clean all \
    && ln -s /usr/bin/node-24 /usr/local/bin/node
WORKDIR /opt/blood
RUN curl -fsSL https://github.com/anomalyco/blood/releases/download/v0.0.22/blood-0.0.22-linux-x86_64.tar.gz -o blood.tar.gz \
    && echo 'f2189452575967f00d754e8a9c67dc6a915f9d8e8110b65514dcf52547e20b7b  blood.tar.gz' | sha256sum -c - \
    && tar xzf blood.tar.gz && rm blood.tar.gz
# The HTTP/2 tests need several concurrent requests even on small machines.
ENV PATH="/opt/blood:$PATH" BLOOD_WORKERS=12 BLOOD_THREADS=12
WORKDIR /tmp
USER nobody
DOCKERFILE

if [[ $# == 1 && $1 == --ci ]]; then
    set -- bash -ex tools/ci.sh
else
    set -- blood test "$@"
fi

tar cf - workspace.blood apps pkg tools/ci.sh | docker run --rm -i --network none --platform linux/amd64 \
    vein-tests:local bash -ec 'cd "$(mktemp -d)"; tar xf -; exec "$@"' test "$@"
