FROM node:24-alpine
WORKDIR /app
COPY package.json ./
# Sem dependências: não há npm install.
COPY . .
RUN mkdir -p data public/uploads
ENV PORT=3000
EXPOSE 3000
VOLUME ["/app/data", "/app/public/uploads"]
CMD ["node", "server.mjs"]
