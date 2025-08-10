import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import dotenv from 'dotenv';

// Load environment variables from .env file
dotenv.config();

interface ValidationResult {
    valid: boolean;
    message: string;
    suggestions?: string[];
}

class SetupValidator {
    private static readonly REQUIRED_ENV_VARS = [
        'AWS_ACCESS_KEY_ID',
        'AWS_SECRET_ACCESS_KEY',
        'SAGEMAKER_ENDPOINT'
    ];

    private static readonly OPTIONAL_ENV_VARS = [
        'AWS_REGION',
        'IMAGE_SELECTION_STRATEGY',
        'PAYLOAD_FORMAT'
    ];

    /**
     * Validate environment variables
     */
    private static validateEnvironment(): ValidationResult {
        const missing: string[] = [];
        const warnings: string[] = [];
        // Check required variables
        SetupValidator.REQUIRED_ENV_VARS.forEach(varName => {
            if (!process.env[varName]) {
                missing.push(varName);
            }
        });

        if (missing.length > 0) {
            return {
                valid: false,
                message: `Missing required environment variables: ${missing.join(', ')}`,
                suggestions: [
                    'Create a .env file with your AWS credentials',
                    'Export variables in your shell: export AWS_ACCESS_KEY_ID=your_key',
                    'Use AWS CLI: aws configure'
                ]
            };
        }

        // Check optional variables
        SetupValidator.OPTIONAL_ENV_VARS.forEach(varName => {
            if (!process.env[varName]) {
                warnings.push(varName);
            }
        });

        // Validate SageMaker endpoint format
        const endpoint = process.env.SAGEMAKER_ENDPOINT;
        if (endpoint && !endpoint.includes('sagemaker') && !endpoint.includes('amazonaws.com')) {
            warnings.push('SAGEMAKER_ENDPOINT format looks suspicious');
        }

        return {
            valid: true,
            message: warnings.length > 0 
                ? `Environment OK. Optional variables not set: ${warnings.join(', ')}`
                : 'Environment variables validated successfully'
        };
    }

    /**
     * Check if test images are available
     */
    private static validateTestImages(): ValidationResult {
        const testImagesPath = path.join(process.cwd(), '.', 'test-images.ts');
        
        if (!fs.existsSync(testImagesPath)) {
            return {
                valid: false,
                message: 'Test images configuration not found',
                suggestions: [
                    'Run: npm run prepare-images path/to/image1.jpg path/to/image2.jpg ...',
                    'Or run: ts-node src/image-encoder.ts img1.jpg img2.png img3.jpeg',
                    'Place 5 test images in a folder and run the encoder'
                ]
            };
        }

        try {
            const content = fs.readFileSync(testImagesPath, 'utf8');
            const imageCount = (content.match(/name: 'image_\d+'/g) || []).length;
            
            if (imageCount === 0) {
                return {
                    valid: false,
                    message: 'No valid images found in test-images.ts',
                    suggestions: ['Re-run the image encoder with valid image files']
                };
            }

            return {
                valid: true,
                message: `Found ${imageCount} test images ready for testing`
            };
        } catch (error) {
            return {
                valid: false,
                message: 'Error reading test images configuration',
                suggestions: ['Check test-images.ts file format and permissions']
            };
        }
    }

    /**
     * Validate k6 installation
     */
    private static validateK6Installation(): ValidationResult {
        
        try {
            const version = execSync('k6 version', { encoding: 'utf8' });
            return {
                valid: true,
                message: `k6 installed: ${version.trim()}`
            };
        } catch (error) {
            return {
                valid: false,
                message: 'k6 is not installed or not in PATH',
                suggestions: [
                    'Install k6: brew install k6 (macOS)',
                    'Install k6: apt-get install k6 (Ubuntu)',
                    'Install k6: choco install k6 (Windows)',
                    'Visit: https://k6.io/docs/get-started/installation/'
                ]
            };
        }
    }

    /**
     * Check TypeScript compilation
     */
    private static validateTypeScriptBuild(): ValidationResult {
        
        try {
            execSync('npm run build', { stdio: 'pipe' });
            
            const distPath = path.join(process.cwd(), 'dist');
            const mainFile = path.join(distPath, 'sagemaker-performance-test.js');
            
            if (!fs.existsSync(mainFile)) {
                return {
                    valid: false,
                    message: 'TypeScript compilation succeeded but output file not found',
                    suggestions: ['Check tsconfig.json output directory configuration']
                };
            }

            return {
                valid: true,
                message: 'TypeScript compilation successful'
            };
        } catch (error) {
            return {
                valid: false,
                message: 'TypeScript compilation failed',
                suggestions: [
                    'Run: npm run build',
                    'Check TypeScript errors in the console',
                    'Ensure all dependencies are installed'
                ]
            };
        }
    }

    /**
     * Create necessary directories
     */
    private static createDirectories(): void {
        const dirs = ['results', 'test-configs', 'test-images'];
        
        dirs.forEach(dir => {
            const dirPath = path.join(process.cwd(), dir);
            if (!fs.existsSync(dirPath)) {
                fs.mkdirSync(dirPath, { recursive: true });
                console.log(`✓ Created directory: ${dir}`);
            }
        });
    }

    /**
     * Generate test configuration files
     */
    private static generateTestConfigs(): void {
        const configs = {
            'gradual-load.json': {
                scenarios: {
                    gradual_load: {
                        executor: 'ramping-vus',
                        startVUs: 0,
                        stages: [
                            { duration: '2m', target: 5 },
                            { duration: '5m', target: 5 },
                            { duration: '2m', target: 10 },
                            { duration: '5m', target: 10 },
                            { duration: '3m', target: 0 }
                        ]
                    }
                }
            },
            'spike-test.json': {
                scenarios: {
                    spike_test: {
                        executor: 'ramping-vus',
                        startVUs: 1,
                        stages: [
                            { duration: '1m', target: 1 },
                            { duration: '30s', target: 50 },
                            { duration: '2m', target: 50 },
                            { duration: '30s', target: 1 },
                            { duration: '1m', target: 1 }
                        ]
                    }
                }
            },
            'stress-test.json': {
                scenarios: {
                    stress_test: {
                        executor: 'ramping-vus',
                        startVUs: 0,
                        stages: [
                            { duration: '2m', target: 10 },
                            { duration: '5m', target: 20 },
                            { duration: '5m', target: 30 },
                            { duration: '5m', target: 40 },
                            { duration: '3m', target: 0 }
                        ]
                    }
                }
            }
        };

        const configDir = path.join(process.cwd(), 'test-configs');
        
        Object.entries(configs).forEach(([filename, config]) => {
            const filePath = path.join(configDir, filename);
            if (!fs.existsSync(filePath)) {
                fs.writeFileSync(filePath, JSON.stringify(config, null, 2));
                console.log(`✓ Created test config: ${filename}`);
            }
        });
    }

    /**
     * Generate sample .env file
     */
    private static generateSampleEnv(): void {
        const envPath = path.join(process.cwd(), '.env.sample');
        
        if (!fs.existsSync(envPath)) {
            const sampleEnv = `# AWS Configuration
AWS_ACCESS_KEY_ID=your_aws_access_key_id
AWS_SECRET_ACCESS_KEY=your_aws_secret_access_key
AWS_REGION=us-east-1

# SageMaker Configuration
SAGEMAKER_ENDPOINT=https://your-endpoint-name.us-east-1.sagemaker.aws.com/invocations

# Test Configuration (Optional)
IMAGE_SELECTION_STRATEGY=random  # Options: random, round-robin, weighted
PAYLOAD_FORMAT=standard          # Options: standard, custom, multimodal

# Performance Thresholds (Optional)
MAX_RESPONSE_TIME_MS=5000
MAX_ERROR_RATE=0.05
`;
            fs.writeFileSync(envPath, sampleEnv);
            console.log('✓ Created .env.sample file');
        }
    }

    /**
     * Run complete validation
     */
    public static async runValidation(): Promise<boolean> {
        console.log('🔍 Validating SageMaker k6 Performance Test Setup');
        console.log('═'.repeat(50));

        const validations = [
            { name: 'Environment Variables', fn: SetupValidator.validateEnvironment },
            { name: 'k6 Installation', fn: SetupValidator.validateK6Installation },
            { name: 'Test Images', fn: SetupValidator.validateTestImages },
            { name: 'TypeScript Build', fn: SetupValidator.validateTypeScriptBuild }
        ];

        let allValid = true;
        const results: Array<{ name: string; result: ValidationResult }> = [];

        for (const validation of validations) {
            const result = validation.fn();
            results.push({ name: validation.name, result });

            const status = result.valid ? '✅' : '❌';
            console.log(`${status} ${validation.name}: ${result.message}`);

            if (!result.valid) {
                allValid = false;
                if (result.suggestions) {
                    console.log('   Suggestions:');
                    result.suggestions.forEach(suggestion => {
                        console.log(`   • ${suggestion}`);
                    });
                }
            }
            console.log();
        }

        // Create necessary directories and files
        if (allValid) {
            console.log('🛠️  Setting up project structure...');
            SetupValidator.createDirectories();
            SetupValidator.generateTestConfigs();
            SetupValidator.generateSampleEnv();
            console.log();
        }

        console.log('═'.repeat(50));
        
        if (allValid) {
            console.log('🎉 Setup validation passed! Ready to run performance tests.');
            console.log('\nNext steps:');
            console.log('1. Run a single test: npm run test:single');
            console.log('2. Run gradual load test: npm run test:gradual');
            console.log('3. Check results in the results/ directory');
        } else {
            console.log('❌ Setup validation failed. Please fix the issues above.');
            console.log('\nQuick start:');
            console.log('1. Copy .env.sample to .env and fill in your credentials');
            console.log('2. Run: npm run prepare-images img1.jpg img2.png img3.jpeg img4.webp img5.jpg');
            console.log('3. Run: npm run validate-setup');
        }

        return allValid;
    }
}

// Run validation if this script is executed directly
if (import.meta.url === `file://${process.argv[1]}`) {
    SetupValidator.runValidation()
        .then(success => {
            process.exit(success ? 0 : 1);
        })
        .catch(error => {
            console.error('Validation error:', error);
            process.exit(1);
        });
}

export { SetupValidator };