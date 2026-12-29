FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/indexer/package.json apps/indexer/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --workspace=apps/indexer --include-workspace-root
COPY apps/indexer apps/indexer
RUN npm run build -w apps/indexer
WORKDIR /app/apps/indexer
ENV PORT=3100
EXPOSE 3100
CMD ["node", "dist/main.js"]
