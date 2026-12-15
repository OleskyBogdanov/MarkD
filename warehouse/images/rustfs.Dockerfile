FROM rustfs/rustfs:1.0.7
USER root
RUN apk upgrade --no-cache
USER rustfs
