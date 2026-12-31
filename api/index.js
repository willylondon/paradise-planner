// Vercel Serverless Function entrypoint — delegates /api/*, /go, and /stats to server.js.
import { handleRequest } from '../server.js';

export default function handler(req, res) {
  return handleRequest(req, res);
}
