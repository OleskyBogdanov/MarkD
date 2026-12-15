FROM postgres:18.7-alpine
# The official entrypoint only needs gosu when starting as root.
RUN unlink /usr/local/bin/gosu
USER postgres
