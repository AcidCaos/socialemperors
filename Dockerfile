FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000

WORKDIR /app
COPY requirements.txt requirements-azure.txt ./
RUN pip install --no-cache-dir -r requirements.txt
ARG WITH_AZURE_TELEMETRY=0
RUN if [ "$WITH_AZURE_TELEMETRY" = 1 ]; then pip install --no-cache-dir -r requirements-azure.txt; fi
ENV SOCIAL_EMPIRES_AZURE_TELEMETRY=$WITH_AZURE_TELEMETRY
COPY . .
RUN python tools/prepare_web_assets.py && chmod +x render-start.sh

EXPOSE 8000
CMD ["./render-start.sh"]
