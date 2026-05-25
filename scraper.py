import requests
import json
from bs4 import BeautifulSoup
from datetime import datetime
from typing import List, Dict


def fetch_36kr() -> List[Dict]:
    """抓取36氪科技"""
    try:
        url = "https://www.36kr.com/information/technologyNews"
        headers = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}
        resp = requests.get(url, headers=headers, timeout=15)
        soup = BeautifulSoup(resp.text, "html.parser")
        articles = soup.select(".article-item")[:5]
        result = []
        for art in articles:
            title_elem = art.select_one("a")
            if title_elem:
                result.append({
                    "source": "36kr",
                    "title": title_elem.text.strip()[:80],
                    "content": "",
                    "url": "https://www.36kr.com" + title_elem.get("href", ""),
                })
        return result
    except Exception as e:
        print(f"36kr: {e}")
        return []


def fetch_jiqizhixin() -> List[Dict]:
    """抓取机器之心"""
    try:
        url = "https://www.jiqizhixin.com/"
        headers = {"User-Agent": "Mozilla/5.0"}
        resp = requests.get(url, headers=headers, timeout=15)
        soup = BeautifulSoup(resp.text, "html.parser")
        items = soup.select(".news-item, .article-item")[:5]
        result = []
        for item in items:
            title_elem = item.select_one("a") or item.select_one("h3")
            if title_elem:
                title = title_elem.text.strip()
                if title:
                    desc = ""
                    desc_elem = item.select_one("p") or item.select_one(".des")
                    if desc_elem:
                        desc = desc_elem.text.strip()[:200]
                    result.append({
                        "source": "机器之心",
                        "title": title[:80],
                        "content": desc,
                        "url": title_elem.get("href", "") if title_elem.name == "a" else "",
                    })
        return result
    except Exception as e:
        print(f"机器之心: {e}")
        return []


def fetch_liangzinews() -> List[Dict]:
    """抓取量子位"""
    try:
        url = "https://www.liangzinews.com/"
        headers = {"User-Agent": "Mozilla/5.0"}
        resp = requests.get(url, headers=headers, timeout=15)
        soup = BeautifulSoup(resp.text, "html.parser")
        items = soup.select(".article-item, .post-item, .news-item")[:5]
        result = []
        for item in items:
            title_elem = item.select_one("a") or item.select_one("h3")
            if title_elem:
                title = title_elem.text.strip()
                if title:
                    result.append({
                        "source": "量子位",
                        "title": title[:80],
                        "content": "",
                        "url": title_elem.get("href", "") if title_elem.name == "a" else "",
                    })
        return result
    except Exception as e:
        print(f"量子位: {e}")
        return []


def fetch_waytoagi() -> List[Dict]:
    """抓取WaytoAGI"""
    try:
        url = "https://www.waytoagi.com/"
        headers = {"User-Agent": "Mozilla/5.0"}
        resp = requests.get(url, headers=headers, timeout=15)
        soup = BeautifulSoup(resp.text, "html.parser")
        items = soup.select(".post-item, .article-item")[:5]
        result = []
        for item in items:
            title_elem = item.select_one("a") or item.select_one("h3")
            if title_elem:
                title = title_elem.text.strip()
                if title:
                    result.append({
                        "source": "WaytoAGI",
                        "title": title[:80],
                        "content": "",
                        "url": title_elem.get("href", "") if title_elem.name == "a" else "",
                    })
        return result
    except Exception as e:
        print(f"WaytoAGI: {e}")
        return []


def fetch_aibase() -> List[Dict]:
    """抓取AIbase"""
    try:
        url = "https://www.aibase.com/"
        headers = {"User-Agent": "Mozilla/5.0"}
        resp = requests.get(url, headers=headers, timeout=15)
        soup = BeautifulSoup(resp.text, "html.parser")
        items = soup.select(".article-item, .post-item")[:5]
        result = []
        for item in items:
            title_elem = item.select_one("a") or item.select_one("h3")
            if title_elem:
                title = title_elem.text.strip()
                if title:
                    result.append({
                        "source": "AIbase",
                        "title": title[:80],
                        "content": "",
                        "url": title_elem.get("href", "") if title_elem.name == "a" else "",
                    })
        return result
    except Exception as e:
        print(f"AIbase: {e}")
        return []


def fetch_xinzhiyuan() -> List[Dict]:
    """抓取新智元"""
    try:
        url = "https://www.yuanrenji.com/"
        headers = {"User-Agent": "Mozilla/5.0"}
        resp = requests.get(url, headers=headers, timeout=15)
        soup = BeautifulSoup(resp.text, "html.parser")
        items = soup.select(".post-title, .article-item")[:5]
        result = []
        for item in items:
            title_elem = item.select_one("a") or item.select_one("h3")
            if title_elem:
                title = title_elem.text.strip()
                if title:
                    result.append({
                        "source": "新智元",
                        "title": title[:80],
                        "content": "",
                        "url": title_elem.get("href", "") if title_elem.name == "a" else "",
                    })
        return result
    except Exception as e:
        print(f"新智元: {e}")
        return []


def fetch_all() -> List[Dict]:
    """抓取所有平台"""
    all_news = []
    all_news.extend(fetch_36kr())
    all_news.extend(fetch_jiqizhixin())
    all_news.extend(fetch_liangzinews())
    all_news.extend(fetch_waytoagi())
    all_news.extend(fetch_aibase())
    all_news.extend(fetch_xinzhiyuan())
    return all_news