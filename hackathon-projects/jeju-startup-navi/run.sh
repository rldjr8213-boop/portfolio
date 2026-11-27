#!/usr/bin/env bash
# Linux/macOS 실행 스크립트
cd "$(dirname "$0")"
[ -x .venv/bin/python ] || { python3 -m venv .venv && .venv/bin/pip install -r requirements.txt; }
[ -f data/processed/sales746.parquet ] || .venv/bin/python -m jeju_agent.data_prep
exec .venv/bin/python -m streamlit run app_streamlit.py --server.address localhost --server.port 8501
