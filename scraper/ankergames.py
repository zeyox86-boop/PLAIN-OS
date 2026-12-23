"""AnkerGames source.

Domain rotates across .net / .to / .com — default .net, override with --base
if a 404 or a different layout appears.
"""
from .generic import scrape as _scrape

BASE = "https://ankergames.net"
SOURCE = "ankergames"


def scrape(sess, base=BASE, pages=3, max_games=500, use_sitemap=False):
    return _scrape(sess, SOURCE, base, pages=pages, max_games=max_games,
                   use_sitemap=use_sitemap, pagination="/page/{n}/")
