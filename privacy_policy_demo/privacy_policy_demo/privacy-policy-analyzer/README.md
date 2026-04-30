# Privacy Policy Analyzer (Serverless + Chrome Extension)

This project contains:

- `web/`: a **Next.js** app that exposes a **serverless** API endpoint to extract, simplify/summarize a privacy policy, and classify risk (Low/Medium/High).
- `extension/`: a **Chrome Extension (Manifest V3)** that, when clicked on any website, finds the site's privacy policy, calls the API, and notifies you with the summary + risk.

## Requirements

- Install **Node.js (LTS)** which includes `node` and `npm`.
- Install **Python 3.8+** and `pip`.
- A [Hugging Face API Token](https://huggingface.co/settings/tokens) for the LLM.

## Setup

1. Create a `.env` file in the `web/` folder and add your Hugging Face API key:
   ```env
   HF_TOKEN=hf_your_key_here
   ```

2. Install Python dependencies:
   ```bash
   cd web
   pip install -r requirements.txt
   ```

3. Install Node.js dependencies:
   ```bash
   npm install
   ```

## Run locally (API)

```bash
npm run dev
```

Your API will be available at `http://localhost:3000/api/analyze`.

## Configure the extension

1. Open `extension/config.js` and set:
   - `ANALYZE_API_BASE` to your deployed URL or `http://localhost:3000`
2. Load unpacked extension:
   - Chrome → `chrome://extensions`
   - Enable **Developer mode**
   - **Load unpacked** → select the `extension/` folder

## Notes / limitations

- The summarizer uses a **Local HuggingFace Retriever** (all-MiniLM-L6-v2) and **Mistral-7B-Instruct** from the Hugging Face Serverless API to summarize and classify risk.
- **Selenium Headless Chrome** is used to bypass simple anti-bot mechanisms.
- Requires local Python execution, meaning this Serverless Next.js API configuration works best in a persistent environment such as a VPS or Docker container rather than pure Vercel serverless (due to Selenium and Python dependencies).

