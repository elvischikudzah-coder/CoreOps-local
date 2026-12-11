# Vantora OCR worker: OpenCV enhancement of receipt photos (the server reads the text).
FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends libglib2.0-0 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 worker && mkdir -p /data/ocr-work && chown worker /data/ocr-work
WORKDIR /worker
COPY requirements.txt .
# Long timeout and retries for slow connections; the cache keeps finished downloads between builds.
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install --default-timeout=300 --retries 10 -r requirements.txt
COPY worker.py .
ENV OCR_WORKER_BIND=0.0.0.0:8300
USER worker
EXPOSE 8300
CMD ["python", "worker.py"]
