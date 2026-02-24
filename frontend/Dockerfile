FROM node:20-alpine
WORKDIR /app

# Najpierw kopiujemy tylko pliki konfiguracyjne
COPY package*.json ./

RUN npm ci
COPY . .

RUN npm run build

EXPOSE 3000

CMD ["npm", "start"]
