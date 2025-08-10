# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is a K6 performance testing suite for AWS SageMaker vision models. The project tests SageMaker endpoints with various load patterns and provides detailed performance metrics and cost analysis.

## Core Architecture

### Main Components

- **sagemaker-performance-test.ts**: Main K6 test script with multiple load scenarios (gradual, constant, spike, stress)
- **aws-auth.ts**: AWS Signature Version 4 authentication implementation for SageMaker API calls
- **image-encoder.ts**: Utility to convert test images to base64 format for API payloads
- **validate-setup.ts**: Setup validation and project initialization script

### Test Flow

1. Images are encoded to base64 using `image-encoder.ts` → generates `test-images.ts`
2. K6 test selects images using configurable strategies (random, round-robin, weighted)
3. AWS SigV4 authentication signs each request to SageMaker endpoint
4. Multiple load scenarios can run concurrently with detailed metrics collection

## Development Commands

### Build & Setup
```bash
npm run build              # Compile TypeScript to dist/
npm run build:watch        # Watch mode compilation
npm run setup              # Install dependencies and validate setup
npm run validate-setup     # Validate environment and dependencies
npm run clean              # Remove dist/ directory
```

### Image Preparation
```bash
npm run prepare-images     # Run image encoder (requires image paths as args)
# Example: ts-node src/image-encoder.ts img1.jpg img2.png img3.jpeg
```

### Performance Testing
```bash
npm run test:single        # Single iteration test (validation)
npm run test:basic         # Basic load test
npm run test:gradual       # Gradual load ramp-up test
npm run test:spike         # Spike load test
npm run test:stress        # Stress test with high VUs
```

## Environment Configuration

Required environment variables:
- `AWS_ACCESS_KEY_ID`: AWS access key
- `AWS_SECRET_ACCESS_KEY`: AWS secret key  
- `SAGEMAKER_ENDPOINT`: Full SageMaker endpoint URL

Optional variables:
- `AWS_REGION`: AWS region (default: us-east-1)
- `IMAGE_SELECTION_STRATEGY`: random | round-robin | weighted
- `PAYLOAD_FORMAT`: standard | custom | multimodal

## File Structure

- `src/`: TypeScript source files
- `dist/`: Compiled JavaScript (K6 execution target)
- `test-configs/`: JSON configuration files for different test scenarios
- `test-images/`: Directory for source images (created by validation script)
- `results/`: Test output and performance reports

## Key Development Notes

- K6 requires compiled JavaScript - always run `npm run build` before testing
- Image encoding must be done before first test run - no images = test failure
- AWS credentials are validated for basic format compliance
- Test scenarios can run concurrently using K6's executor system
- Comprehensive metrics include custom counters for inference success/failure
- Cost analysis assumes ml.m5.large pricing ($0.115/hour)

## Testing Workflow

1. Set up environment variables (copy .env.sample to .env)
2. Prepare test images: `npm run prepare-images path/to/images/*`
3. Validate setup: `npm run validate-setup`
4. Run tests: `npm run test:single` (validation), then load tests
5. Check results in console output and results/ directory