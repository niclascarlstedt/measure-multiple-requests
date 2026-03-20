import axios from 'axios';
import * as fs from 'fs';
import { performance } from 'perf_hooks';
import * as dotenv from 'dotenv';
import * as path from 'path';

dotenv.config();

interface Variant {
  name: string;
  url?: string;
  headers: Record<string, string>;
}

interface Config {
  url?: string;
  iterations: number;
  delayMs?: number;
  variants: Variant[];
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

interface Result {
  name: string;
  latencies: number[];
  avg: number;
  min: number;
  max: number;
  median: number;
  p95: number;
  p99: number;
  edgeCacheStatuses: string[];
  upstreamCacheStatuses: string[];
}

async function measure() {
  const config: Config = JSON.parse(fs.readFileSync('./config.json', 'utf8'));
  const authCookie = process.env.AUTH_COOKIE;
  const apiKey = process.env.API_KEY;

  if (!authCookie) {
    console.warn('Warning: AUTH_COOKIE is not set. Requests may be unauthorized.');
  }
  if (!apiKey) {
    console.warn('Warning: API_KEY is not set. The fourth variant may fail.');
  }

  const results: Result[] = [];

  for (const variant of config.variants) {
    console.log(`\nMeasuring variant: ${variant.name}...`);
    const latencies: number[] = [];
    const edgeCacheStatuses: string[] = [];
    const upstreamCacheStatuses: string[] = [];

    for (let i = 0; i < config.iterations; i++) {
      const headers = { ...variant.headers };
      if (authCookie) {
        headers['Cookie'] = authCookie;
      }

      // Replace placeholders with environment variables
      for (const [key, value] of Object.entries(headers)) {
        if (value.startsWith('env.')) {
          const envVarName = value.split('.')[1];
          const envValue = process.env[envVarName];
          if (envValue) {
            headers[key] = envValue;
          } else {
            console.warn(`Warning: Header ${key} refers to environment variable ${envVarName} which is not set.`);
          }
        }
      }

      const requestUrl = variant.url || config.url;
      if (!requestUrl) {
        throw new Error(`No URL provided for variant ${variant.name} and no global URL set.`);
      }

      const start = performance.now();
      try {
        const response = await axios.get(requestUrl, {
          headers,
          validateStatus: () => true,
          timeout: 10000,
        });
        const end = performance.now();
        latencies.push(end - start);

        // Debug: Log headers for the first iteration
        if (i === 0) {
          console.log(`\nHeaders for ${variant.name}:`, JSON.stringify(response.headers, null, 2));
        }

        const edgeStatus = response.headers['cf-cache-status'] || 'N/A';
        const upstreamStatus = response.headers['x-upstream-cf-cache-status'] || 'N/A';

        edgeCacheStatuses.push(edgeStatus as string);
        upstreamCacheStatuses.push(upstreamStatus as string);

        if (i % 10 === 0) process.stdout.write('.');

        if (config.delayMs) {
          await sleep(config.delayMs);
        }
      } catch (error: any) {
        console.error(`\nError requesting ${variant.name} at iteration ${i + 1}: ${error.message}`);
      }
    }

    if (latencies.length > 0) {
      const sorted = [...latencies].sort((a, b) => a - b);
      const avg = latencies.reduce((a, b) => a + b, 0) / latencies.length;
      const median = sorted[Math.floor(sorted.length * 0.5)];
      const p95 = sorted[Math.floor(sorted.length * 0.95)];
      const p99 = sorted[Math.floor(sorted.length * 0.99)];
      const min = sorted[0];
      const max = sorted[sorted.length - 1];

      results.push({
        name: variant.name,
        latencies,
        avg,
        min,
        max,
        median,
        p95,
        p99,
        edgeCacheStatuses: [...new Set(edgeCacheStatuses)],
        upstreamCacheStatuses: [...new Set(upstreamCacheStatuses)],
      });
    }
  }

  // Create output directory
  const outputDir = './output';
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir);
  }

  // Generate filename based on date
  const timeParts = new Date().toISOString().split('T');
  const dateStr = timeParts[0] || '';
  const time = timeParts && timeParts.length > 1 && timeParts[1]?.replace(/:/g, '-') || '';
  const outputPath = path.join(outputDir, `${dateStr}_${time}.md`);


  // Generate Markdown table
  let mdContent = `# Performance Measurement Results - ${dateStr}\n\n`;
  mdContent += `**Iterations:** ${config.iterations}\n`;
  mdContent += `**Delay:** ${config.delayMs}ms\n\n`;

  mdContent += `| Variant | Avg (ms) | Median (ms) | P95 (ms) | P99 (ms) | Min (ms) | Max (ms) | Edge Cache | Upstream Cache |\n`;
  mdContent += `| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |\n`;

  for (const r of results) {
    //const variantConfig = config.variants.find(v => v.name === r.name);
    //const url = variantConfig?.url || config.url || 'N/A';
    mdContent += `| **${r.name}** | ${r.avg.toFixed(2)} | ${r.median.toFixed(2)} | ${r.p95.toFixed(2)} | ${r.p99.toFixed(2)} | ${r.min.toFixed(2)} | ${r.max.toFixed(2)} | ${r.edgeCacheStatuses.join(', ')} | ${r.upstreamCacheStatuses.join(', ')} |\n`;
  }

  fs.writeFileSync(outputPath, mdContent);
  console.log(`\n\nResults written to: ${outputPath}`);

  console.log('\nFinal Statistics:');
  console.table(results.map(r => ({
    Variant: r.name,
    'Avg (ms)': r.avg.toFixed(2),
    'P95 (ms)': r.p95.toFixed(2),
    'P99 (ms)': r.p99.toFixed(2),
    'Min (ms)': r.min.toFixed(2),
    'Edge': r.edgeCacheStatuses.join(', '),
    'Upstream': r.upstreamCacheStatuses.join(', ')
  })));
}

measure().catch(console.error);
