// "What Buffett did" cards on the crash replays. Only replays where Warren
// Buffett made a documented move during that crash get one (no card for
// DEMO_2016). scripts/prerender.py reads the JSON between the markers, so keep
// it strict JSON. Nifty levels are closes from scripts/data/nifty50_closes.csv.
export const BUFFETT_CARDS = /*json:start*/{
  "GFC_2008": {
    "moves": [
      "23 Sep 2008: Berkshire Hathaway agreed to put $5 billion into Goldman Sachs preferred shares paying 10% a year, plus warrants to buy $5 billion more of its stock. The Nifty 50 closed at 4,126.90 that day.",
      "16 Oct 2008: in a New York Times article titled “Buy American. I Am.”, he wrote that he was buying US shares for his own account, and that he had no idea where prices would be a month or a year later."
    ],
    "india": "In India, the Nifty 50 closed at 3,074.35 in the first session after his article, fell another 17.9% to 2,524.20 on 27 October 2008, and was back at 6,301.55 by 9 November 2010. He was early, not right about the bottom, and patient enough for that not to matter.",
    "sources": [
      {"name": "Goldman Sachs press release, 23 Sep 2008", "url": "https://www.goldmansachs.com/pressroom/press-releases/2008/berkshire-hathaway-invest"},
      {"name": "The New York Times, 16 Oct 2008", "url": "https://www.nytimes.com/2008/10/17/opinion/17buffett.html"}
    ]
  },
  "COVID_2020": {
    "moves": [
      "April 2020: Berkshire Hathaway sold all its shares in the four big US airlines. On 2 May he told shareholders the world had changed for airlines and that buying them had been his mistake."
    ],
    "india": "In India, domestic passenger flights stopped from 25 March to 25 May 2020 under the lockdown. The Nifty 50 fell 37.2% by 23 March and was back at its February level by 6 November. His move was about one industry's future, not a guess at where the market would bottom.",
    "sources": [
      {"name": "CNBC, 2 May 2020", "url": "https://www.cnbc.com/2020/05/02/warren-buffett-says-berkshire-sold-its-entire-position-in-airlines-because-of-the-coronavirus.html"},
      {"name": "Business Today, 20 May 2020", "url": "https://www.businesstoday.in/industry/aviation/story/coronavirus-impact-domestic-air-travel-to-resume-from-may-25-258788-2020-05-20"}
    ]
  }
}/*json:end*/;

export const BUFFETT_ARTICLE = "/learn/warren-buffett-investing-lessons";
