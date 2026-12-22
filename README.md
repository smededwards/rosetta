# Rosetta

[![Powered by Supadata](https://supadata.ai/badge/powered-by-supadata-light.svg)](https://supadata.ai/r/QF0PXR7W)

A small local app for turning publicly accessible Facebook and YouTube videos into text. Rosetta uses Supadata to retrieve or generate transcripts and display the current credit balance.

## Run it

1. Create a Supadata account and API key at <https://dash.supadata.ai/>. The free tier includes 100 credits per month.
2. Copy .env.example to .env and set SUPADATA_API_KEY.
3. Run npm start and open <http://localhost:3000>.

Paste one URL per line or choose a .txt or .md file containing one URL per line. Rosetta processes each video and downloads all results together, including errors for links that could not be transcribed. Native transcripts use 1 credit; AI-generated transcripts use 2 credits per video minute. Rosetta shows the account’s remaining credits and refreshes the balance after each batch. Only public videos are supported. The API key stays on the Node server.# rosetta
