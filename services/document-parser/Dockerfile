ARG BASE_IMAGE=python:3.10-slim-bookworm
FROM ${BASE_IMAGE}

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONPATH=/app \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_PROGRESS_BAR=off \
    PIP_NO_CACHE_DIR=1 \
    OPENBLAS_NUM_THREADS=1 \
    OMP_NUM_THREADS=1 \
    MKL_NUM_THREADS=1 \
    NUMEXPR_NUM_THREADS=1 \
    DOCLING_ARTIFACTS_PATH=/opt/docling/models \
    MOVO_DOC_PROCESSING_LIBREOFFICE_BIN=/usr/bin/libreoffice

WORKDIR /app

ARG INSTALL_SYSTEM_DEPS_AT_BUILD=true
ARG INSTALL_PYTHON_DEPS_AT_BUILD=true
ARG PYTORCH_ACCELERATOR=cpu
ARG PYTORCH_CPU_INDEX_URL=https://download.pytorch.org/whl/cpu
ARG PYTORCH_CUDA_INDEX_URL=
ARG MOVO_APT_MIRROR=
ARG MOVO_APT_SECURITY_MIRROR=
ARG MOVO_PYPI_INDEX_URL=
COPY scripts /tmp/document-parser-scripts
RUN if [ -n "${MOVO_APT_MIRROR}" ]; then \
        for source_file in /etc/apt/sources.list /etc/apt/sources.list.d/debian.sources; do \
            if [ -f "${source_file}" ]; then \
                sed -i "s|http://deb.debian.org/debian|${MOVO_APT_MIRROR}|g; s|https://deb.debian.org/debian|${MOVO_APT_MIRROR}|g" "${source_file}"; \
                if [ -n "${MOVO_APT_SECURITY_MIRROR}" ]; then \
                    sed -i "s|http://deb.debian.org/debian-security|${MOVO_APT_SECURITY_MIRROR}|g; s|https://deb.debian.org/debian-security|${MOVO_APT_SECURITY_MIRROR}|g; s|http://security.debian.org/debian-security|${MOVO_APT_SECURITY_MIRROR}|g; s|https://security.debian.org/debian-security|${MOVO_APT_SECURITY_MIRROR}|g" "${source_file}"; \
                fi; \
            fi; \
        done; \
    fi \
    && if [ -n "${MOVO_PYPI_INDEX_URL}" ]; then \
        python -m pip config set global.index-url "${MOVO_PYPI_INDEX_URL}"; \
    fi
RUN if [ "${INSTALL_SYSTEM_DEPS_AT_BUILD}" = "true" ]; then \
        unset XZ_DEFAULTS XZ_OPT \
        && rm -f /etc/apt/apt.conf.d/docker-clean \
        && python /tmp/document-parser-scripts/apt_with_mirror_fallback.py install \
            ca-certificates \
            curl \
            fontconfig \
            poppler-utils \
            fonts-wqy-zenhei \
            fonts-noto-cjk \
            fonts-liberation2 \
            fonts-crosextra-carlito \
            fonts-crosextra-caladea \
            fonts-dejavu-core \
            libgl1 \
            libglib2.0-0 \
            libgomp1 \
            libreoffice-core \
            libreoffice-common \
            libreoffice-writer \
            libreoffice-calc \
            libreoffice-impress; \
    else \
        echo "Skip apt system dependencies in build stage (INSTALL_SYSTEM_DEPS_AT_BUILD=false)"; \
    fi

COPY fonts/60-movo-office-fallbacks.conf /etc/fonts/conf.d/60-movo-office-fallbacks.conf
RUN fc-cache -f \
    && python /tmp/document-parser-scripts/verify_office_fonts.py \
    && python /tmp/document-parser-scripts/verify_office_preview.py

COPY requirements.txt /tmp/requirements.txt
COPY requirements-docling.txt /tmp/requirements-docling.txt

ARG PYTORCH_CPU_FIND_LINKS=
RUN if [ "${INSTALL_PYTHON_DEPS_AT_BUILD}" = "true" ]; then \
        python -m pip install --progress-bar off --upgrade pip setuptools wheel \
        && case "${PYTORCH_ACCELERATOR}" in \
            cpu) \
                if [ -n "${PYTORCH_CPU_FIND_LINKS}" ]; then \
                    python -m pip install --progress-bar off --find-links "${PYTORCH_CPU_FIND_LINKS}" "torch>=2.2.2,<3.0.0" "torchvision>=0,<1"; \
                else \
                    python -m pip install --progress-bar off --index-url "${PYTORCH_CPU_INDEX_URL}" "torch>=2.2.2,<3.0.0" "torchvision>=0,<1"; \
                fi ;; \
            cu128|cu130) \
                python -m pip install --progress-bar off --index-url "${PYTORCH_CUDA_INDEX_URL:-https://download.pytorch.org/whl/${PYTORCH_ACCELERATOR}}" "torch>=2.2.2,<3.0.0" "torchvision>=0,<1" ;; \
            default) \
                echo "Skip PyTorch preinstall (PYTORCH_ACCELERATOR=default)" ;; \
            *) \
                echo "Unsupported PYTORCH_ACCELERATOR=${PYTORCH_ACCELERATOR}" >&2; exit 2 ;; \
        esac \
        && python -m pip install --progress-bar off -r /tmp/requirements.txt \
        && python -m pip install --progress-bar off --prefer-binary -r /tmp/requirements-docling.txt \
        && python -m pip uninstall --yes pip wheel \
        && find /usr/local/lib/python3.10/ensurepip/_bundled -type f -delete; \
    else \
        echo "Skip Python dependencies in build stage (INSTALL_PYTHON_DEPS_AT_BUILD=false)"; \
    fi \
    && python -c "from docling.document_converter import DocumentConverter; print('docling ok')" \
    && python -c "import torch; print(f'torch {torch.__version__}, cuda_available={torch.cuda.is_available()}, cuda={torch.version.cuda}')"

ARG INSTALL_DOCLING_MODELS_AT_BUILD=true
ARG MOVO_HF_ENDPOINT=
ARG MOVO_HF_TIMEOUT=120
RUN if [ "${INSTALL_DOCLING_MODELS_AT_BUILD}" = "true" ]; then \
        if [ -n "${MOVO_HF_ENDPOINT}" ]; then export HF_ENDPOINT="${MOVO_HF_ENDPOINT}"; fi; \
        HF_HUB_DISABLE_XET=1 HF_HUB_ETAG_TIMEOUT="${MOVO_HF_TIMEOUT}" HF_HUB_DOWNLOAD_TIMEOUT="${MOVO_HF_TIMEOUT}" \
            python /tmp/document-parser-scripts/download_docling_models.py \
        && HF_HUB_OFFLINE=1 python /tmp/document-parser-scripts/verify_docling_runtime.py; \
    else \
        echo "Skip Docling model download and verification (INSTALL_DOCLING_MODELS_AT_BUILD=false)"; \
    fi

ARG MOVO_SECURITY_REFRESH=local
RUN test -n "${MOVO_SECURITY_REFRESH}" \
    && python /tmp/document-parser-scripts/apt_with_mirror_fallback.py upgrade

ENV HF_HUB_OFFLINE=1

COPY entrypoint.sh /app/entrypoint.sh
RUN chmod +x /app/entrypoint.sh

COPY app /app/app
COPY .env.example /app/.env.example

EXPOSE 8200

ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["api"]
