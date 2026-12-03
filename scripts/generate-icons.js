#!/usr/bin/env node

/**
 * Icon Generation Script
 * 
 * This script helps convert the SVG icon to PNG files.
 * 
 * Install dependencies:
 * npm install sharp
 * 
 * Run:
 * node scripts/generate-icons.js
 */

const fs = require('fs');
const path = require('path');

console.log('📱 PWA Icon Generation Script');
console.log('');
console.log('To generate the PNG icons from app-icon.svg:');
console.log('');
console.log('Option 1 - Using online converter:');
console.log('1. Go to https://cloudconvert.com/svg-to-png');
console.log('2. Upload public/app-icon.svg');
console.log('3. Set output sizes:');
console.log('   - 180x180 → save as apple-touch-icon.png');
console.log('   - 192x192 → save as icon-192.png');
console.log('   - 512x512 → save as icon-512.png');
console.log('   - 32x32 → save as favicon-32x32.png');
console.log('4. Also create favicon.ico (16x16, 32x32)');
console.log('');
console.log('Option 2 - Using Sharp (npm install sharp):');
console.log('');

// If sharp is available, use it
try {
  const sharp = require('sharp');
  
  const svgPath = path.join(__dirname, '../public/app-icon.svg');
  const publicDir = path.join(__dirname, '../public');
  
  if (!fs.existsSync(svgPath)) {
    console.log('❌ app-icon.svg not found in public directory');
    process.exit(1);
  }
  
  const svgBuffer = fs.readFileSync(svgPath);
  
  const sizes = [
    { size: 180, name: 'apple-touch-icon.png' },
    { size: 192, name: 'icon-192.png' },
    { size: 512, name: 'icon-512.png' },
    { size: 32, name: 'favicon-32x32.png' }
  ];
  
  async function generateIcons() {
    console.log('🎨 Generating PNG icons...');
    
    for (const { size, name } of sizes) {
      const outputPath = path.join(publicDir, name);
      await sharp(svgBuffer)
        .resize(size, size)
        .png()
        .toFile(outputPath);
      console.log(`✅ Generated ${name} (${size}x${size})`);
    }
    
    console.log('');
    console.log('🎉 All icons generated successfully!');
    console.log('');
    console.log('📱 To test on iPhone:');
    console.log('1. Open Safari and go to your app');
    console.log('2. Tap the Share button');
    console.log('3. Tap "Add to Home Screen"');
    console.log('4. You should see your custom icon!');
  }
  
  generateIcons().catch(console.error);
  
} catch (error) {
  console.log('ℹ️ Sharp not installed. Install with: npm install sharp');
  console.log('   Then run this script again for automatic icon generation.');
} 