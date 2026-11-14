FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
COPY rag-entrypoint.sh .
RUN sed -i 's/\r$//' rag-entrypoint.sh && chmod +x rag-entrypoint.sh
EXPOSE 8000
ENTRYPOINT ["./rag-entrypoint.sh"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
