#!/usr/bin/env python3
"""Measure latency and throughput with bounded HTTP GET requests."""

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import http.client
import math
import os
import threading
import time
from urllib.parse import urlsplit


@dataclass
class Sample:
    status: int | None = None
    headers_ms: float | None = None
    total_ms: float = 0
    size: int = 0
    encoding: str = 'identity'
    error: str | None = None

    @property
    def succeeded(self):
        return self.error is None and self.status is not None and 200 <= self.status < 300


def get(url, headers, timeout):
    connection_type = http.client.HTTPSConnection if url.scheme == 'https' else http.client.HTTPConnection
    conn = connection_type(url.hostname, url.port, timeout=timeout)
    target = url.path or '/'
    if url.query:
        target += '?' + url.query

    sample = Sample()
    started = time.perf_counter()
    try:
        conn.request('GET', target, headers=headers)
        with conn.getresponse() as response:
            sample.headers_ms = (time.perf_counter() - started) * 1000
            sample.status = response.status
            sample.encoding = response.getheader('Content-Encoding', 'identity')
            expected_size = response.length
            # Count the bytes transferred as sent, without inflating gzip/Brotli.
            while chunk := response.read(64 * 1024):
                sample.size += len(chunk)
            if expected_size is not None and sample.size != expected_size:
                sample.error = 'IncompleteRead'
    except (OSError, http.client.HTTPException, ValueError) as error:
        # Never log raw exceptions or request headers, which can contain a cookie.
        sample.error = type(error).__name__
    finally:
        sample.total_ms = (time.perf_counter() - started) * 1000
        conn.close()
    return sample


def timing_line(label, values):
    if not values:
        return
    values = sorted(values)
    percentiles = '  '.join(
        f'p{p}={values[math.ceil(p * len(values) / 100) - 1]:.1f} ms'
        for p in (50, 95, 99)
    )
    print(f'{label}: {percentiles}  max={values[-1]:.1f} ms')


def report(samples, elapsed):
    successes = [sample for sample in samples if sample.succeeded]
    statuses = Counter(sample.status for sample in samples if sample.status is not None)
    errors = Counter(sample.error for sample in samples if sample.error)
    print(f'Responses: {len(successes)}/{len(samples)} successful in {elapsed:.2f} s '
          f'({len(successes) / elapsed:.1f} successful req/s)')
    print('HTTP status:', dict(sorted(statuses.items())), '| Transport errors:', dict(sorted(errors.items())))
    timing_line('Through headers (approximate TTFB)', [sample.headers_ms for sample in successes])
    timing_line('Through body', [sample.total_ms for sample in successes])
    if successes:
        encodings = Counter(sample.encoding for sample in successes)
        print(f'Mean response body: {sum(sample.size for sample in successes) / len(successes):.0f} B '
              f'| Content-Encoding: {dict(encodings)}')
    return len(successes) == len(samples)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('url', nargs='?', default='http://127.0.0.1:8000/healthz')
    parser.add_argument('-n', '--requests', type=int, default=30, help='Timed GET requests, between 1 and 1000')
    parser.add_argument('-c', '--concurrency', type=int, default=2, help='Maximum simultaneous requests, between 1 and 10')
    parser.add_argument('--rate', type=float, default=5, help='Maximum request starts per second, between 0.5 and 20')
    parser.add_argument('--timeout', type=float, default=30, help='Socket timeout in seconds')
    parser.add_argument('--warmup', type=int, default=2, help='GET requests before the timed batch, between 0 and 10')
    parser.add_argument('--first-request', action='store_true', help='Report one GET separately before warmup')
    parser.add_argument('--encoding', choices=('auto', 'br', 'gzip', 'identity'), default='auto',
                        help='Accept-Encoding to send with each request (auto offers Brotli and gzip)')
    parser.add_argument('--cookie-env', metavar='VARIABLE', help='Read an optional Cookie header from this environment variable')
    args = parser.parse_args()
    if not (1 <= args.requests <= 1000 and 1 <= args.concurrency <= 10 and 0 <= args.warmup <= 10):
        parser.error('out of range: requests (1–1000), concurrency (1–10) or warmup (0–10)')
    if not (0.5 <= args.rate <= 20 and 0 < args.timeout <= 180):
        parser.error('out of range: rate (0.5–20) or timeout (above 0, at most 180)')
    try:
        url = urlsplit(args.url)
        port = url.port
    except ValueError:
        parser.error('invalid HTTP(S) URL')
    if (url.scheme not in ('http', 'https') or not url.hostname or not url.netloc or port == 0
            or url.username is not None or url.fragment):
        parser.error('specify an HTTP(S) URL without embedded credentials or a fragment')

    encoding = 'br, gzip' if args.encoding == 'auto' else args.encoding
    headers = {'Accept-Encoding': encoding, 'User-Agent': 'SocialEmpires-Benchmark/1.0'}
    if args.cookie_env:
        cookie = os.environ.get(args.cookie_env)
        if not cookie:
            parser.error('the chosen cookie environment variable is empty or missing')
        if url.scheme != 'https' and url.hostname not in ('127.0.0.1', '::1', 'localhost'):
            parser.error('cookies require HTTPS unless using localhost')
        if any(ord(char) < 32 or ord(char) >= 127 for char in cookie):
            parser.error('the cookie must contain printable ASCII only')
        headers['Cookie'] = cookie

    launch_lock = threading.Lock()
    next_launch = time.perf_counter()

    def paced_get(_=None):
        nonlocal next_launch
        with launch_lock:
            remaining = next_launch - time.perf_counter()
            if remaining > 0:
                time.sleep(remaining)
            next_launch = time.perf_counter() + 1 / args.rate
        return get(url, headers, args.timeout)

    # New connections include TCP/TLS cost. Redirects are reported as HTTP 3xx.
    first_ok = True
    if args.first_request:
        print('First request (before warmup)')
        first = paced_get()
        first_headers = f'{first.headers_ms:.1f} ms' if first.headers_ms is not None else 'unavailable'
        print(f'HTTP status: {first.status} | Through headers: {first_headers} | '
              f'Through body: {first.total_ms:.1f} ms | Body: {first.size} B | Error: {first.error}')
        first_ok = first.succeeded

    for _ in range(args.warmup):
        sample = paced_get()
        if not sample.succeeded:
            print('Warmup failed. Timed requests skipped.')
            report([sample], sample.total_ms / 1000)
            return 1

    print(f'Timed batch ({args.concurrency} concurrent, maximum {args.rate:g} starts/s)')
    started = time.perf_counter()
    with ThreadPoolExecutor(max_workers=args.concurrency) as pool:
        samples = list(pool.map(paced_get, range(args.requests)))
    batch_ok = report(samples, time.perf_counter() - started)
    return 0 if first_ok and batch_ok else 1


if __name__ == '__main__':
    raise SystemExit(main())
