FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY scripts ./scripts
COPY public ./public
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0
EXPOSE 3000
# DB와 키 파일은 컨테이너를 지워도 남도록 볼륨(/app/data)에 저장한다.
VOLUME ["/app/data"]
CMD ["node", "src/server.js"]
