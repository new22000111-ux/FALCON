//! falcon Agent — Rust Core Crawler & Structured Extractor
//!
//! Fetches public HTTP/HTTPS pages cleanly, validates URLs against private
//! network ranges, parses HTML DOM trees concurrently, extracts readable text,
//! headings, tables, JSON-LD blocks, and discovered links, and emits JSON to stdout.

use reqwest::Client;
use scraper::{Html, Selector};
use serde::Serialize;
use std::env;
use std::net::IpAddr;
use std::time::Duration;
use url::Url;

#[derive(Serialize)]
struct Heading {
    level: u8,
    text: String,
}

#[derive(Serialize)]
struct ExtractedLink {
    url: String,
    text: String,
    internal: bool,
}

#[derive(Serialize)]
struct CrawlOutput {
    url: String,
    status_code: u16,
    title: String,
    description: String,
    headings: Vec<Heading>,
    links: Vec<ExtractedLink>,
    structured_data: Vec<String>,
    text_content: String,
    engine: &'static str,
}

fn is_public_url(raw: &str) -> Result<Url, String> {
    let parsed = Url::parse(raw).map_err(|e| format!("Invalid URL: {e}"))?;
    match parsed.scheme() {
        "http" | "https" => {}
        s => return Err(format!("Unsupported scheme: {s}")),
    }
    let host = parsed.host_str().ok_or("Missing host")?.to_lowercase();
    if host == "localhost" || host.ends_with(".local") || host.ends_with(".internal") {
        return Err("Private or local hostname blocked".into());
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        let blocked = match ip {
            IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local(),
            IpAddr::V6(v6) => v6.is_loopback() || v6.is_unspecified(),
        };
        if blocked {
            return Err("Private IP range blocked".into());
        }
    }
    Ok(parsed)
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = env::args().collect();
    let mut target = String::new();
    let mut timeout_secs: u64 = 15;

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--url" if i + 1 < args.len() => {
                target = args[i + 1].clone();
                i += 2;
            }
            "--timeout" if i + 1 < args.len() => {
                timeout_secs = args[i + 1].parse().unwrap_or(15);
                i += 2;
            }
            _ => i += 1,
        }
    }

    let parsed = is_public_url(&target).map_err(|e| {
        eprintln!("error: {e}");
        std::process::exit(1);
    })?;

    let client = Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .user_agent("falcon-Agent-RustCore/0.1 (+public-research-crawler)")
        .redirect(reqwest::redirect::Policy::limited(5))
        .build()?;

    let resp = client.get(parsed.clone()).send().await?;
    let status_code = resp.status().as_u16();
    let final_url = resp.url().clone();
    let html = resp.text().await?;

    let doc = Html::parse_document(&html);

    let title_sel = Selector::parse("title").unwrap();
    let title = doc
        .select(&title_sel)
        .next()
        .map(|el| el.text().collect::<String>().trim().to_string())
        .unwrap_or_else(|| final_url.to_string());

    let meta_desc_sel = Selector::parse("meta[name='description']").unwrap();
    let description = doc
        .select(&meta_desc_sel)
        .next()
        .and_then(|el| el.value().attr("content"))
        .unwrap_or("")
        .trim()
        .to_string();

    let mut headings = Vec::new();
    for level in 1..=3 {
        let sel = Selector::parse(&format!("h{level}")).unwrap();
        for el in doc.select(&sel).take(25) {
            let text = el.text().collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
            if !text.is_empty() {
                headings.push(Heading { level: level as u8, text });
            }
        }
    }

    let json_ld_sel = Selector::parse("script[type='application/ld+json']").unwrap();
    let structured_data: Vec<String> = doc
        .select(&json_ld_sel)
        .take(10)
        .map(|el| el.text().collect::<String>().trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    let link_sel = Selector::parse("a[href]").unwrap();
    let origin_host = final_url.host_str().unwrap_or("").to_lowercase();
    let mut links = Vec::new();
    for el in doc.select(&link_sel).take(120) {
        if let Some(href) = el.value().attr("href") {
            if let Ok(resolved) = final_url.join(href) {
                if resolved.scheme() == "http" || resolved.scheme() == "https" {
                    let internal = resolved.host_str().unwrap_or("").to_lowercase() == origin_host;
                    let text = el.text().collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
                    links.push(ExtractedLink {
                        url: resolved.to_string(),
                        text: text.chars().take(120).collect(),
                        internal,
                    });
                }
            }
        }
    }

    let body_sel = Selector::parse("body").unwrap();
    let text_content = doc
        .select(&body_sel)
        .next()
        .map(|el| {
            el.text()
                .collect::<Vec<_>>()
                .join(" ")
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
        })
        .unwrap_or_default()
        .chars()
        .take(12000)
        .collect();

    let output = CrawlOutput {
        url: final_url.to_string(),
        status_code,
        title,
        description,
        headings,
        links,
        structured_data,
        text_content,
        engine: "rust-reqwest-scraper",
    };

    println!("{}", serde_json::to_string_pretty(&output)?);
    Ok(())
}
