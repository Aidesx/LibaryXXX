FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
EXPOSE 3100 3101
CMD ["node", "--env-file=.env", "server/main.js"]