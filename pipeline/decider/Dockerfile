# Strands Decider inference server on CPU, pinned for a reproducible evaluation.
FROM python:3.12-slim

RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu "torch==2.15.0" "torchvision" \
 && pip install --no-cache-dir "strands-decider==0.4.0"

ENV MODEL_ID=StrandsAgents/strands-decider-E4B-gemma4-v2-2611 \
    MODEL_REVISION=1717bca732ba4ef8c8c531fbc9875fafaf858811 \
    HF_HOME=/models

RUN useradd --create-home decider && mkdir -p /models && chown decider /models
USER decider

# Binds 0.0.0.0 inside the container only; run.sh publishes the port on 127.0.0.1.
CMD ["sh", "-c", "path=$(python -c \"from huggingface_hub import snapshot_download as d; print(d('$MODEL_ID', revision='$MODEL_REVISION'))\") && exec strands-decider serve \"$path\" --device cpu --host 0.0.0.0 --port 8000"]
