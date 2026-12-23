"""SteamRIP source — WordPress root-slug catalog, /page/N/ pagination."""
from .generic import scrape as _scrape

BASE = "https://steamrip.com"
SOURCE = "steamrip"


def scrape(sess, base=BASE, pages=3, max_games=500, use_sitemap=False):
    return _scrape(sess, SOURCE, base, pages=pages, max_games=max_games,
                   use_sitemap=use_sitemap, pagination="/page/{n}/")
