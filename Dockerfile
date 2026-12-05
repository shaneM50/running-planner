FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
RUN mkdir -p /data && chown node:node /data
# Uses SQLite at /data unless DATABASE_URL is set (e.g. a Neon database).
ENV NODE_ENV=production PORT=3000 DB_PATH=/data/planner.db
VOLUME /data
EXPOSE 3000
USER node
CMD ["npm", "start"]
