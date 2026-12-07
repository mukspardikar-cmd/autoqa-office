FROM node:22-bookworm-slim
WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY package*.json ./
RUN npm ci
RUN npx playwright install --with-deps chromium
COPY . .
RUN npm run build
ENV NODE_ENV=production
EXPOSE 10000
CMD npx next start -H 0.0.0.0 -p ${PORT:-10000}
