// sagemaker-performance-test.ts
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend, Counter } from 'k6/metrics';
import { testImages, TestImage } from '../test-images.js';
import { AWSAuth } from './aws-auth.js';

// Constants
const HTTP_STATUS_OK = 200;
const ERROR_BODY_PREVIEW_LENGTH = 200;
const ML_M5_LARGE_HOURLY_COST = 0.115; // USD per hour

// Custom metrics for detailed analysis
const errorRate = new Rate('error_rate');
const responseTime = new Trend('response_time');
const successfulInferences = new Counter('successful_inferences');
const failedInferences = new Counter('failed_inferences');
const throttledRequests = new Counter('throttled_requests');
const imageTypeMetrics = new Counter('image_type_counter');

// Configuration interfaces
interface AWSConfig {
    accessKeyId: string;
    secretAccessKey: string;
    region: string;
}

interface SageMakerPayload {
    instances: Array<{
        image: string;
        [key: string]: any;
    }>;
}

interface TestMetrics {
    testDuration: number;
    totalRequests: number;
    failedRequests: number;
    averageResponseTime: number;
    p95ResponseTime: number;
    p99ResponseTime: number;
    errorRate: number;
    successfulInferences: number;
    failedInferences: number;
    throttledRequests: number;
}

// Environment configuration
const SAGEMAKER_ENDPOINT = __ENV.SAGEMAKER_ENDPOINT || 'https://your-endpoint-name.region.sagemaker.aws.com/invocations';
const TARGET_VARIANT = __ENV.TARGET_VARIANT || ''; // Optional: specify production variant
const AWS_CONFIG: AWSConfig = {
    accessKeyId: __ENV.AWS_ACCESS_KEY_ID || '',
    secretAccessKey: __ENV.AWS_SECRET_ACCESS_KEY || '',
    region: __ENV.AWS_REGION || 'us-east-1'
};

// Validate configuration
if (!AWS_CONFIG.accessKeyId || !AWS_CONFIG.secretAccessKey) {
    throw new Error('AWS credentials are required. Set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY environment variables.');
}

if (SAGEMAKER_ENDPOINT.includes('your-endpoint-name')) {
    throw new Error('Please set your actual SageMaker endpoint URL in SAGEMAKER_ENDPOINT environment variable.');
}

// Initialize AWS Auth
const awsAuth = new AWSAuth(
    AWS_CONFIG.accessKeyId,
    AWS_CONFIG.secretAccessKey,
    AWS_CONFIG.region
);

// Test scenarios configuration
export const options = {
    scenarios: {
        // Scenario 1: Gradual Load Test
        gradual_load: {
            executor: 'ramping-vus',
            startVUs: 0,
            stages: [
                { duration: '2m', target: 5 },   // Ramp up to 5 users
                { duration: '5m', target: 5 },   // Stay at 5 users
                { duration: '2m', target: 10 },  // Ramp up to 10 users
                { duration: '5m', target: 10 },  // Stay at 10 users
                { duration: '2m', target: 20 },  // Ramp up to 20 users
                { duration: '5m', target: 20 },  // Stay at 20 users
                { duration: '3m', target: 0 },   // Ramp down
            ],
            tags: { test_type: 'gradual_load' },
        },
        
        // Scenario 2: Constant Load Test (parallel)
        constant_load: {
            executor: 'constant-vus',
            vus: 5,
            duration: '10m',
            startTime: '1m', // Start after gradual load begins
            tags: { test_type: 'constant_load' },
        }
    },
    
    thresholds: {
        // Performance thresholds - adjust based on your requirements
        'http_req_duration': ['p(95)<5000'], // 95% of requests should be below 5s
        'http_req_failed': ['rate<0.05'],    // Error rate should be below 5%
        'response_time': ['p(99)<8000'],     // 99% of response times below 8s
        'error_rate': ['rate<0.1'],          // Custom error rate below 10%
        'successful_inferences': ['count>100'], // At least 100 successful inferences
    },
};

// Image selection strategies
class ImageSelector {
    private static imageIndex = 0;

    // Round-robin selection
    static getNextImage(): TestImage {
        const image = testImages[this.imageIndex % testImages.length];
        this.imageIndex++;
        return image;
    }

    // Random selection
    static getRandomImage(): TestImage {
        const randomIndex = Math.floor(Math.random() * testImages.length);
        return testImages[randomIndex];
    }

    // Weighted selection (favor smaller images for performance)
    static getWeightedRandomImage(): TestImage {
        const weights = testImages.map((img: TestImage) => {
            switch (img.expectedSize) {
                case 'small': return 0.5;
                case 'medium': return 0.3;
                case 'large': return 0.2;
                default: return 0.33;
            }
        });

        const totalWeight = weights.reduce((sum: number, weight: number) => sum + weight, 0);
        let random = Math.random() * totalWeight;

        for (let i = 0; i < testImages.length; i++) {
            random -= weights[i];
            if (random <= 0) {
                return testImages[i];
            }
        }

        return testImages[0]; // Fallback
    }
}

// Payload generator based on common SageMaker formats
class PayloadGenerator {
    // Standard format for most vision models  
    static createStandardPayload(image: TestImage, additionalParams?: Record<string, any>): string {
        return JSON.stringify({
            image: image.data
        });
    }

    // Format for custom inference containers
    static createCustomPayload(image: TestImage, format: 'tensor' | 'raw' = 'raw'): string {
        return JSON.stringify({
            image: image.data,
            format: format
        });
    }

    // Format for multi-modal models
    static createMultiModalPayload(image: TestImage, text?: string): string {
        return JSON.stringify({
            instances: [{
                image: image.data,
                text: text || "Analyze this image",
                parameters: {
                    max_tokens: 100,
                    temperature: 0.1
                }
            }]
        });
    }
}

// Main test function
export default function (): void {
    console.log('🔄 Starting test iteration...');
    // Select image based on strategy (can be configured via env var)
    const strategy = __ENV.IMAGE_SELECTION_STRATEGY || 'random';
    let selectedImage: TestImage;

    switch (strategy) {
        case 'round-robin':
            selectedImage = ImageSelector.getNextImage();
            break;
        case 'weighted':
            selectedImage = ImageSelector.getWeightedRandomImage();
            break;
        default:
            selectedImage = ImageSelector.getRandomImage();
    }
    // Generate payload (configurable format)
    const payloadFormat = __ENV.PAYLOAD_FORMAT || 'standard';
    let payload: string;
    switch (payloadFormat) {
        case 'custom':
            payload = PayloadGenerator.createCustomPayload(selectedImage);
            break;
        case 'multimodal':
            payload = PayloadGenerator.createMultiModalPayload(selectedImage);
            break;
        default:
            payload = PayloadGenerator.createStandardPayload(selectedImage);
    }

    // Get signed headers using AWS SigV4
    const baseHeaders: Record<string, string> = {
        'Accept': 'application/json'
    };
    
    // Add target variant header if specified
    if (TARGET_VARIANT) {
        baseHeaders['X-Amzn-SageMaker-Target-Variant'] = TARGET_VARIANT;
    }
    
    const headers = awsAuth.getSageMakerHeaders(SAGEMAKER_ENDPOINT, payload, baseHeaders);

    // Record the start time
    const startTime = Date.now();

    // Make the inference request
    const response = http.post(SAGEMAKER_ENDPOINT, payload, {
        headers: headers,
        timeout: '30s',
        tags: {
            image_name: selectedImage.name,
            image_size: selectedImage.expectedSize,
            payload_format: payloadFormat,
            selection_strategy: strategy,
        },
    });

    // Calculate response time
    const duration = Date.now() - startTime;
    responseTime.add(duration);
    
    // Track image type metrics
    imageTypeMetrics.add(1, { image_size: selectedImage.expectedSize });

    // Comprehensive response validation
    const validationChecks = {
        'status is 200': (r: any) => r.status === HTTP_STATUS_OK,
        'response has body': (r: any) => r.body && r.body.length > 0,
        'response time < 10s': (r: any) => r.timings.duration < 10000,
        'response time < 5s': (r: any) => r.timings.duration < 5000,
        'valid JSON response': (r: any) => {
            try {
                const parsed = JSON.parse(r.body);
                return typeof parsed === 'object';
            } catch (e) {
                return false;
            }
        },
        'response has predictions': (r: any) => {
            try {
                const parsed = JSON.parse(r.body);
                return parsed.predictions || parsed.outputs || parsed.result;
            } catch (e) {
                return false;
            }
        }
    };

    const success = check(response, validationChecks);

    // Record detailed metrics
    if (success && response.status === HTTP_STATUS_OK) {
        successfulInferences.add(1);
        errorRate.add(false);
    } else {
        failedInferences.add(1);
        errorRate.add(true);
        
        // Log detailed error information
        console.error(`❌ Request failed for ${selectedImage.name}:`);
        console.error(`   Status: ${response.status}`);
        console.error(`   Size: ${selectedImage.expectedSize} (${selectedImage.sizeInKB}KB)`);
        console.error(`   Duration: ${response.timings.duration}ms`);
        console.error(`   Body: ${typeof response.body === 'string' ? response.body.substring(0, ERROR_BODY_PREVIEW_LENGTH) : '[Binary data]'}...`);
    }

    // Track specific error types
    if (response.status === 429) {
        throttledRequests.add(1);
        console.warn(`⚠️  Throttled request for ${selectedImage.name}`);
    } else if (response.status >= 500) {
        console.error(`🔥 Server error ${response.status} for ${selectedImage.name}`);
    } else if (response.status === 403) {
        console.error(`🔐 Authentication error for ${selectedImage.name}`);
    }

    // Adaptive think time based on response
    let thinkTime = 1; // Base think time

    if (response.status === 429) {
        thinkTime = 5; // Wait longer after throttling
    } else if (response.timings.duration > 5000) {
        thinkTime = 2; // Wait longer after slow responses
    } else if (selectedImage.expectedSize === 'large') {
        thinkTime = 1.5; // Slightly longer for large images
    }

    sleep(thinkTime + Math.random() * 0.5); // Add some jitter
}

// Setup function
export function setup(): any {
    console.log('🚀 Setting up k6 performance test for SageMaker vision model');
    console.log('═'.repeat(60));
    console.log(`📡 Endpoint: ${SAGEMAKER_ENDPOINT}`);
    console.log(`🗃️  Test images: ${testImages.length}`);
    console.log(`🌍 Region: ${AWS_CONFIG.region}`);
    if (TARGET_VARIANT) {
        console.log(`🎯 Target Variant: ${TARGET_VARIANT}`);
    }
    
    // Validate images
    const validImages = testImages.filter((img: TestImage) => img.data && img.data.length > 0);
    if (validImages.length === 0) {
        throw new Error('❌ No valid test images found. Run the image encoder first!');
    }

    // Print image distribution
    const sizeDistribution = testImages.reduce((acc: Record<string, number>, img: TestImage) => {
        acc[img.expectedSize] = (acc[img.expectedSize] || 0) + 1;
        return acc;
    }, {} as Record<string, number>);

    console.log('\n📊 Image distribution:');
    Object.entries(sizeDistribution).forEach(([size, count]) => {
        console.log(`   ${size.padEnd(8)}: ${count} image(s)`);
    });
    
    console.log('═'.repeat(60));
    
    return {
        totalImages: testImages.length,
        validImages: validImages.length,
        distribution: sizeDistribution
    };
}

// Teardown function
export function teardown(data: any): void {
    console.log('\n🏁 Performance test completed');
    console.log('═'.repeat(40));
    console.log(`✅ Images tested: ${data.validImages}/${data.totalImages}`);
}

// Enhanced summary handler
export function handleSummary(data: any): Record<string, any> {
    const metrics = data.metrics;
    
    const summary: TestMetrics = {
        testDuration: metrics.iteration_duration?.avg || 0,
        totalRequests: metrics.http_reqs?.count || 0,
        failedRequests: metrics.http_req_failed?.count || 0,
        averageResponseTime: metrics.http_req_duration?.avg || 0,
        p95ResponseTime: metrics.http_req_duration?.values?.['p(95)'] || 0,
        p99ResponseTime: metrics.http_req_duration?.values?.['p(99)'] || 0,
        errorRate: metrics.http_req_failed?.rate || 0,
        successfulInferences: metrics.successful_inferences?.count || 0,
        failedInferences: metrics.failed_inferences?.count || 0,
        throttledRequests: metrics.throttled_requests?.count || 0,
    };

    // Calculate additional metrics
    const throughput = summary.totalRequests / (data.state.testRunDurationMs / 1000);
    const costPerInference = calculateCostPerInference(summary.successfulInferences);

    const detailedReport = `
🔍 SAGEMAKER VISION MODEL PERFORMANCE REPORT
${'═'.repeat(50)}
📊 VOLUME METRICS:
   Total Requests:        ${summary.totalRequests.toLocaleString()}
   Successful Inferences: ${summary.successfulInferences.toLocaleString()}
   Failed Inferences:     ${summary.failedInferences.toLocaleString()}
   Throttled Requests:    ${summary.throttledRequests.toLocaleString()}

⚡ PERFORMANCE METRICS:
   Throughput:           ${throughput.toFixed(2)} req/sec
   Average Response:     ${summary.averageResponseTime.toFixed(2)}ms
   95th Percentile:      ${summary.p95ResponseTime.toFixed(2)}ms
   99th Percentile:      ${summary.p99ResponseTime.toFixed(2)}ms

📈 QUALITY METRICS:
   Error Rate:           ${(summary.errorRate * 100).toFixed(2)}%
   Success Rate:         ${((1 - summary.errorRate) * 100).toFixed(2)}%
   Throttle Rate:        ${((summary.throttledRequests / summary.totalRequests) * 100).toFixed(2)}%

💰 COST ANALYSIS:
   Est. Cost/Inference:  $${costPerInference.toFixed(4)}
   Est. Hourly Cost:     $${(throughput * 3600 * costPerInference).toFixed(2)}

🎯 RECOMMENDATIONS:
${generateRecommendations(summary, throughput)}
${'═'.repeat(50)}
`;

    return {
        'performance-summary.json': JSON.stringify({
            ...summary,
            throughput,
            costPerInference,
            timestamp: new Date().toISOString()
        }, null, 2),
        stdout: detailedReport
    };
}

// Helper functions
function calculateCostPerInference(successfulInferences: number): number {
    // Estimate based on typical SageMaker ml.m5.large pricing
    const hourlyEndpointCost = ML_M5_LARGE_HOURLY_COST;
    const testDurationHours = 24 / 60; // 24 minutes in hours
    const totalCost = hourlyEndpointCost * testDurationHours;
    
    return successfulInferences > 0 ? totalCost / successfulInferences : 0;
}

function generateRecommendations(summary: TestMetrics, throughput: number): string {
    const recommendations: string[] = [];

    if (summary.errorRate > 0.05) {
        recommendations.push('   🔧 High error rate detected - consider scaling up instances');
    }

    if (summary.p95ResponseTime > 3000) {
        recommendations.push('   🚀 P95 latency high - consider optimizing model or scaling');
    }

    if (summary.throttledRequests > 0) {
        recommendations.push('   ⏱️  Throttling detected - increase endpoint capacity');
    }

    if (throughput < 5) {
        recommendations.push('   📈 Low throughput - consider better instance types');
    }

    if (summary.errorRate < 0.01 && summary.p95ResponseTime < 1000) {
        recommendations.push('   ✨ Excellent performance - current setup is optimal');
    }

    return recommendations.length > 0 ? recommendations.join('\n') : '   ✅ No specific recommendations - performance within acceptable range';
}