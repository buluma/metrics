# Base image
FROM node:22-bookworm-slim

WORKDIR /metrics

# Setup
# System dependencies are installed before copying the repository so this layer stays cached across code changes
RUN apt-get update \
  # Install latest chrome dev package, fonts to support major charsets and skip chromium download on puppeteer install
  # Based on https://github.com/GoogleChrome/puppeteer/blob/master/docs/troubleshooting.md#running-puppeteer-in-docker
  && apt-get install -y wget gnupg ca-certificates libgconf-2-4 \
  && wget -q -O - https://dl-ssl.google.com/linux/linux_signing_key.pub | apt-key add - \
  && sh -c 'echo "deb [arch=amd64] http://dl.google.com/linux/chrome/deb/ stable main" >> /etc/apt/sources.list.d/google.list' \
  && apt-get update \
  && apt-get install -y google-chrome-stable fonts-ipafont-gothic fonts-wqy-zenhei fonts-thai-tlwg fonts-kacst fonts-freefont-ttf libxss1 libx11-xcb1 libxtst6 lsb-release --no-install-recommends \
  # Install deno for miscellaneous scripts
  && apt-get install -y curl unzip \
  && curl -fsSL https://deno.land/x/install/install.sh | DENO_INSTALL=/usr/local sh \
  # Install ruby to support github licensed gem
  && apt-get install -y ruby-full git g++ cmake pkg-config libssl-dev xz-utils \
  && gem install licensed \
  # Install python for node-gyp
  && apt-get install -y python3 \
  # Install cairo/pango headers so canvas (used by gifencoder) can build from source, as it has no prebuilt binary for this Node version
  && apt-get install -y libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev \
  # Clean apt/lists
  && rm -rf /var/lib/apt/lists/*

# Skip puppeteer's browser download (here and in projects installed at runtime, e.g. by the licenses plugin setup)
# The system Chrome is used instead, through PUPPETEER_BROWSER_PATH
# PUPPETEER_SKIP_CHROMIUM_DOWNLOAD below is the legacy name, ignored by recent puppeteer versions
ENV PUPPETEER_SKIP_DOWNLOAD=true

# Install node modules (cached until package files change)
COPY package.json package-lock.json /metrics/
RUN npm ci

# Copy repository and rebuild indexes
COPY . /metrics
RUN chmod +x /metrics/source/app/action/index.mjs \
  && npm run build

# Environment variables
ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD true
ENV PUPPETEER_BROWSER_PATH "/usr/bin/google-chrome-stable"

# Execute GitHub action
ENTRYPOINT node /metrics/source/app/action/index.mjs
