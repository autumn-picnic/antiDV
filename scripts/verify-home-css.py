"""Compare the public homepage and Azure origins against the built image."""
import hashlib
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import urlopen


class Stylesheets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.paths = []

    def handle_starttag(self, tag, attrs):
        link = dict(attrs)
        if tag == 'link' and link.get('rel') == 'stylesheet':
            path = urlsplit(link['href']).path
            if path.startswith('/_next/static/css/'):
                self.paths.append(path)


def read(url):
    with urlopen(url, timeout=15) as response:
        if response.status != 200 or response.url != url:
            raise ValueError(f'Unexpected response for {url}')
        return response.read()


def verify(manifest, origins):
    expected = {}
    for line in Path(manifest).read_text().splitlines():
        digest, filename = line.split()
        expected['/_next/' + filename.removeprefix('.next/')] = digest
    reference = None
    for origin in origins:
        page = Stylesheets()
        page.feed(read(origin + '/').decode())
        print(origin, page.paths, flush=True)
        if not page.paths or (reference is not None and page.paths != reference):
            raise ValueError(f'Missing or inconsistent homepage CSS at {origin}')
        reference = page.paths
        for path in page.paths:
            if path not in expected or hashlib.sha256(read(origin + path)).hexdigest() != expected[path]:
                raise ValueError(f'{origin}{path} does not match the release image')


if __name__ == '__main__':
    verify(sys.argv[1], sys.argv[2:])
