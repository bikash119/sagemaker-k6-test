#!/usr/bin/env node

// Load environment variables from .env file
import dotenv from 'dotenv';
import { execSync } from 'child_process';

dotenv.config();

// Get K6 arguments from command line
const k6Args = process.argv.slice(2).join(' ');

// Required environment variables for K6
const envVars = [
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY', 
    'AWS_REGION',
    'SAGEMAKER_ENDPOINT',
    'IMAGE_SELECTION_STRATEGY',
    'PAYLOAD_FORMAT'
];

// Build K6 command with environment variables
const envArgs = envVars
    .filter(envVar => process.env[envVar])
    .map(envVar => `--env ${envVar}="${process.env[envVar]}"`)
    .join(' ');

const command = `k6 ${envArgs} ${k6Args}`;

console.log(`Running: ${command}`);

try {
    execSync(command, { stdio: 'inherit' });
} catch (error) {
    process.exit(error.status || 1);
}