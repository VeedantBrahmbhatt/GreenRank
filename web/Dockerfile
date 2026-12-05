# GreenRank server for Hugging Face Spaces (Docker SDK) or any container host.
FROM node:22-slim
ENV NODE_ENV=production PORT=7860
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
USER node
EXPOSE 7860
CMD ["node", "server.js"]
