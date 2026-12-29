FROM postgres:17-trixie AS runtime
# gosu is useless without root, and has known vulnerabilities
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/* && rm /usr/local/bin/gosu
USER postgres
