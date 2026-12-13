# Built and pushed to ACR by .github/workflows/cd.yml
FROM php:8.6-apache@sha256:17e914da4f48db2a395f3a9e69206cd311b2d8dfdebc802477a31a69a246ecff

# mbstring: Parsedown (banner rendering) calls mb_strlen. The official
# PHP 8.6 images no longer ship mbstring (8.5's did), so install it when
# it's missing. --disable-mbregex skips Oniguruma, whose mb_ereg_*
# functions are deprecated in 8.6 and unused here (Issue #37).
RUN docker-php-ext-install mysqli \
    && (php -m | grep -qx mbstring || { docker-php-ext-configure mbstring --disable-mbregex && docker-php-ext-install mbstring; }) \
    && apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

# Use PHP's production settings. The official image ships no php.ini, so
# PHP otherwise runs on built-in defaults: display_errors on (warnings and
# deprecations printed to visitors) and no output buffering (setcookie()
# after the page starts printing fails -- broke the callsign cookie in
# frontend submit.php). Errors still go to the container logs.
RUN mv "$PHP_INI_DIR/php.ini-production" "$PHP_INI_DIR/php.ini"

# Self-referencing redirects (Issue #110). TLS ends at Traefik, so Apache
# sees plain http and, by default, builds the redirects it makes itself
# (mod_dir adding the slash to /api/v1 or /admin, for example) as
# http://. Taking the scheme, host and port from SITE_URL instead makes
# them https://status.amsat.org/... in production and the right
# localhost port in local dev. It has to go inside the default
# <VirtualHost *:80>: a vhost takes its scheme and port from its own
# address, not from a global ServerName. SITE_URL is required in every
# deploy (README), and the smoke test checks the Location it produces.
RUN sed -i 's|^<VirtualHost \*:80>$|&\n\tServerName ${SITE_URL}\n\tUseCanonicalName On|' \
        /etc/apache2/sites-available/000-default.conf \
    && grep -q 'ServerName ${SITE_URL}' /etc/apache2/sites-available/000-default.conf

COPY . /var/www/html/
