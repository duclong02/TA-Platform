# TA Talent Hub backend image (T-036, ADR-0011): ONE image for both Cloud Run services. The
# process reads ROLE=api|worker at start (src/config/config.ts) and mounts only that role's routes.
#
#   docker build -f apps/backend/Dockerfile -t tahub-backend:local .     (context: repository root)
#
# How to run it: apps/backend/DOCKER.md.
#
# Base image (ADR-0011), pinned by digest (taken from the CI build of 2026-12-24). To update it,
# take the tag's current digest, which the CI step "Backend image - tools as non-root" prints.
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202

# --- manifests only, so dependency layers are rebuilt only when dependencies change ---
FROM ${NODE_IMAGE} AS manifests
WORKDIR /app
ENV CI=true
RUN npm install --global pnpm@10.28.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/backend/package.json apps/backend/
COPY contracts/package.json contracts/

# --- compile: all backend dependencies, `prisma generate`, nest build ---
FROM manifests AS build
# --ignore-scripts: no install script runs; `pnpm build` runs prisma generate itself, with no
# engine download (scripts/prisma-generate.mjs).
RUN pnpm install --frozen-lockfile --ignore-scripts --filter "@tahub/backend..."
COPY tsconfig.base.json ./
COPY contracts/ contracts/
COPY apps/backend/ apps/backend/
RUN pnpm --filter @tahub/backend build

# --- production node_modules only ---
FROM manifests AS prod-deps
COPY apps/backend/scripts/prune-prod-modules.mjs /tmp/
# The prune drops what `--prod` still installs for OPTIONAL peers (Prisma CLI, TypeScript, ...).
RUN pnpm install --frozen-lockfile --ignore-scripts --prod --filter "@tahub/backend..." \
  && node /tmp/prune-prod-modules.mjs apps/backend

# --- runtime ---
FROM ${NODE_IMAGE} AS runtime
# Tools (ADR-0011). All land in /usr/bin, inside the fixed PATH of the isolated children
# (src/parsing/isolation/spawn-isolated.ts CHILD_PATH).
#   tesseract + vie/eng     OCR              libreoffice-writer-nogui  DOC/DOCX -> PDF
#   poppler-utils           pdfinfo/toppm    libvips-tools             photo combine
#   libheif-examples/de265  HEIC             util-linux                prlimit
#   fonts-noto-core         Vietnamese       fonts-liberation2         Arial/Times metrics
# `upgrade` takes the distribution's security fixes that are newer than the base image (TC-112).
# Two dependencies we do not use are then removed (fewer parsers next to untrusted files):
# ImageMagick (only behind libvips' magickload fallback; uploads are JPEG, PNG or HEIC) and Python
# (only for libvips-tools' vipsprofile script). libvips declares both, so dpkg is forced; the last
# command fails the build if anything libvips loads is then missing. Do not apt-get on top of this.
# (word splitting is intended for the package list; an empty list makes dpkg, and the build, fail)
# hadolint ignore=DL3005,DL3008,DL4006,SC2046
RUN apt-get update \
  && apt-get upgrade -y \
  && apt-get install -y --no-install-recommends \
    tini \
    util-linux \
    poppler-utils \
    tesseract-ocr \
    tesseract-ocr-vie \
    tesseract-ocr-eng \
    libreoffice-writer-nogui \
    libvips-tools \
    libheif-examples \
    libde265-0 \
    fonts-noto-core \
    fonts-liberation2 \
  && dpkg --purge --force-depends $(dpkg-query -W -f='${binary:Package}\n' \
    | grep -E '^(python3|libpython3|libmagickcore|libmagickwand|imagemagick)') \
  && rm -f /usr/lib/*-linux-gnu/vips-modules-*/vips-magick.so \
  && ! { ldd /usr/lib/*-linux-gnu/libvips.so.42 /usr/lib/*-linux-gnu/vips-modules-*/*.so | grep 'not found'; } \
  && rm -rf /var/lib/apt/lists/* \
  # The app is started with `node`; package managers are not needed at run time.
  && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
    /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*

# Application files stay owned by root: the runtime user can read but not change them.
WORKDIR /app/apps/backend
COPY --from=prod-deps /app/node_modules /app/node_modules
COPY --from=prod-deps /app/apps/backend/node_modules ./node_modules
COPY --from=build /app/apps/backend/dist ./dist
COPY apps/backend/package.json ./
# STORAGE_ADAPTER=local only (docker compose); staging and production use R2.
RUN install -d -o 1000 -g 1000 /var/lib/tahub

# PHOTO_TOOLS=vips also for APP_ENV=local/ci (their default is the ImageMagick stand-in, which
# this image does not contain). PORT is overridden by Cloud Run.
ENV NODE_ENV=production \
  PHOTO_TOOLS=vips \
  PORT=8080
# Returned by GET /api/v1/health. Last, so a new SHA does not invalidate the layers above.
ARG GIT_SHA=dev
ENV GIT_SHA=${GIT_SHA}

# `node` user of the base image.
USER 1000:1000
EXPOSE 8080
# tini is PID 1: forwards signals and reaps the grandchildren of converted documents.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/main.js"]
