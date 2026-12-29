# Build with stdin only: no checkout, configuration, tokens or portraits in a layer.
ARG BASE=ubuntu:24.04
FROM ${BASE}
USER root
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    git ca-certificates curl python3 xz-utils build-essential cmake pkg-config \
    ffmpeg libgl1 libglib2.0-0 libgomp1 libopenblas-dev libssl-dev libcurl4-openssl-dev \
    util-linux vulkan-tools libvulkan-dev glslc spirv-headers mesa-vulkan-drivers \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /gnm
ENV HOME=/gnm GNM_SKIP_APT=1 GNM_IN_DOCKER=1 PYTHONUNBUFFERED=1
ENTRYPOINT []
