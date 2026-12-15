FROM node:26-alpine
RUN apk add --no-cache tzdata

WORKDIR /app
COPY . .

RUN npm install -g corepack
RUN yarn install --immutable

CMD ["node", "./main.mjs"]
