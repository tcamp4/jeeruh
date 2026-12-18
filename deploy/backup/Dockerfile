FROM postgres:17-bookworm@sha256:d37cf83f425854e3332fe14def56d7f1562ee512fe7b7888b9754e3b62d32a85
RUN apt-get update && apt-get install -y --no-install-recommends age ca-certificates && rm -rf /var/lib/apt/lists/*
COPY backup.sh /usr/local/bin/backlogbear-backup
USER postgres
ENTRYPOINT ["/usr/local/bin/backlogbear-backup"]
