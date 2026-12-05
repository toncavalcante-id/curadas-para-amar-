FROM node:24-alpine
WORKDIR /app
COPY package.json ./
# Sem dependências: não há npm install.
COPY . .
RUN mkdir -p data public/uploads
EXPOSE 3000
CMD ["node", "server.mjs"]
