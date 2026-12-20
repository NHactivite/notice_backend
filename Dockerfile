# ---- Build stage ----
FROM node:22-alpine AS builder
WORKDIR /app

# Install dependencies (production + dev, needed for tsc)
COPY package.json package-lock.json ./
RUN npm ci

# Copy source and compile TypeScript
COPY tsconfig.json ./
COPY app.ts ./
COPY src/ ./src/
RUN npm run build

# ---- Runtime stage ----
FROM node:22-alpine AS runner
WORKDIR /app

# Production dependencies only
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Copy compiled output
COPY --from=builder /app/dist ./dist

# Cloud Run injects PORT at runtime; default to 8080 to match Cloud Run's default
ENV PORT=8080
ENV NODE_ENV=production

# Non-root user for security
RUN addgroup -S appgroup && adduser -S appuser -G appgroup
USER appuser

EXPOSE 8080

CMD ["node", "dist/app.js"]
