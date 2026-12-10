FROM python:3.12-slim-bookworm

LABEL org.opencontainers.image.source="https://github.com/Uthmangunu/agent-arena" \
      org.opencontainers.image.licenses="Apache-2.0"

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    ARENA_HOME=/data

WORKDIR /app

COPY pyproject.toml README.md LICENSE THIRD_PARTY_NOTICES ./
COPY agent_arena/ ./agent_arena/

RUN python -m pip install --no-cache-dir . \
    && groupadd --gid 10001 arena \
    && useradd --uid 10001 --gid arena --no-create-home --home-dir /data arena \
    && install -d -m 0700 -o arena -g arena /data

USER arena
EXPOSE 3000

CMD ["arena", "serve", "--host", "0.0.0.0", "--port", "3000", "--no-browser"]
