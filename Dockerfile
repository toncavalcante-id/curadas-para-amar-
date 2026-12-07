FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
RUN mkdir -p data public/uploads
EXPOSE 3000
CMD ["node", "server.mjs"]
