#!/usr/bin/env node
/**
 * Lighthouse Theme Builder
 *
 * Builds theme.css with an optional base64-encoded background image.
 *
 * Usage:
 *   node build-theme.js                    # solid dark background (no image)
 *   node build-theme.js background.jpg     # embed image as base64
 *
 * Output: theme.css in the current directory
 */

const fs = require('fs');
const path = require('path');

const imageArg = process.argv[2];
let bgRule;

if (imageArg && fs.existsSync(imageArg)) {
  const b64 = fs.readFileSync(imageArg).toString('base64');
  const ext = path.extname(imageArg).toLowerCase().replace('.', '');
  const mime = ext === 'png' ? 'image/png' : 'image/jpeg';
  bgRule = `background: url('data:${mime};base64,${b64}') center/cover fixed no-repeat;`;
  console.log(`Embedding ${imageArg} (${(b64.length / 1024).toFixed(0)}KB base64)`);
} else {
  bgRule = 'background: #0a1018;';
  if (imageArg) console.log(`Warning: ${imageArg} not found, using solid background`);
  else console.log('No image provided, using solid dark background');
}

// Read the CSS template
const templatePath = path.join(__dirname, 'theme-template.css');
if (!fs.existsSync(templatePath)) {
  console.error('Error: theme-template.css not found');
  process.exit(1);
}

let css = fs.readFileSync(templatePath, 'utf8');
css = css.replace('/*{{BACKGROUND_RULE}}*/', bgRule);

fs.writeFileSync(path.join(__dirname, 'theme.css'), css);
console.log(`Written: theme.css (${(css.length / 1024).toFixed(0)}KB)`);
