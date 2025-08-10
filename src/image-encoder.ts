import * as fs from 'fs';
import * as path from 'path';
import dotenv from 'dotenv';

// Load environment variables from .env file
dotenv.config();

interface ImageData {
    name: string;
    data: string;
    expectedSize: 'small' | 'medium' | 'large';
    originalPath: string;
    sizeInKB: number;
}

export class ImageEncoder {
    private static readonly SIZE_THRESHOLDS = {
        small: 100, // KB
        large: 500  // KB
    };

    /**
     * Convert a single image file to base64
     */
    static encodeImage(imagePath: string): string {
        try {
            const imageBuffer = fs.readFileSync(imagePath);
            return imageBuffer.toString('base64');
        } catch (error) {
            throw new Error(`Failed to encode image ${imagePath}: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
    }

    /**
     * Determine image size category based on file size
     */
    private static categorizeSize(sizeInBytes: number): 'small' | 'medium' | 'large' {
        const sizeInKB = sizeInBytes / 1024;
        if (sizeInKB < this.SIZE_THRESHOLDS.small) return 'small';
        if (sizeInKB > this.SIZE_THRESHOLDS.large) return 'large';
        return 'medium';
    }

    /**
     * Process multiple images from a directory or file list
     */
    static async encodeMultipleImages(imagePaths: string[]): Promise<ImageData[]> {
        const encodedImages: ImageData[] = [];

        for (let i = 0; i < imagePaths.length; i++) {
            const imagePath = imagePaths[i];
            
            try {
                // Check if file exists
                if (!fs.existsSync(imagePath)) {
                    console.warn(`Warning: Image not found at ${imagePath}`);
                    continue;
                }

                // Get file stats
                const stats = fs.statSync(imagePath);
                const sizeInKB = Math.round(stats.size / 1024);
                
                // Encode to base64
                const base64Data = this.encodeImage(imagePath);
                
                // Create image data object
                const imageData: ImageData = {
                    name: `image_${i + 1}`,
                    data: base64Data,
                    expectedSize: this.categorizeSize(stats.size),
                    originalPath: imagePath,
                    sizeInKB: sizeInKB
                };

                encodedImages.push(imageData);
                console.log(`✓ Encoded ${path.basename(imagePath)} (${sizeInKB}KB) as ${imageData.expectedSize}`);

            } catch (error) {
                console.error(`✗ Failed to process ${imagePath}: ${error instanceof Error ? error.message : 'Unknown error'}`);
            }
        }

        return encodedImages;
    }

    /**
     * Generate TypeScript code for the encoded images
     */
    static generateImageConfig(encodedImages: ImageData[]): string {
        const imageConfigCode = `// Generated test images configuration
export const testImages = [
${encodedImages.map(img => `    {
        name: '${img.name}',
        data: '${img.data.substring(0, 100)}...', // Truncated for display - use full data in actual file
        expectedSize: '${img.expectedSize}' as const,
        originalPath: '${img.originalPath}',
        sizeInKB: ${img.sizeInKB}
    }`).join(',\n')}
];

export type ImageSize = 'small' | 'medium' | 'large';

export interface TestImage {
    name: string;
    data: string;
    expectedSize: ImageSize;
    originalPath: string;
    sizeInKB: number;
}`;

        return imageConfigCode;
    }

    /**
     * Save encoded images to a TypeScript file
     */
    static async saveImagesConfig(
        imagePaths: string[], 
        outputPath: string = './test-images.ts'
    ): Promise<void> {
        try {
            console.log('Starting image encoding process...');
            
            const encodedImages = await this.encodeMultipleImages(imagePaths);
            
            if (encodedImages.length === 0) {
                throw new Error('No images were successfully encoded');
            }

            // Generate the full config with actual base64 data
            const fullImageConfig = `// Generated test images configuration
export const testImages = [
${encodedImages.map(img => `    {
        name: '${img.name}',
        data: '${img.data}',
        expectedSize: '${img.expectedSize}' as const,
        originalPath: '${img.originalPath}',
        sizeInKB: ${img.sizeInKB}
    }`).join(',\n')}
];

export type ImageSize = 'small' | 'medium' | 'large';

export interface TestImage {
    name: string;
    data: string;
    expectedSize: ImageSize;
    originalPath: string;
    sizeInKB: number;
}`;

            // Write to file
            fs.writeFileSync(outputPath, fullImageConfig, 'utf8');
            
            console.log(`\n✓ Successfully generated ${outputPath}`);
            console.log(`✓ Encoded ${encodedImages.length} images`);
            console.log('✓ Ready for k6 performance testing!\n');

            // Print summary
            this.printSummary(encodedImages);

        } catch (error) {
            console.error(`Error saving images config: ${error instanceof Error ? error.message : 'Unknown error'}`);
            throw error;
        }
    }

    /**
     * Print encoding summary
     */
    private static printSummary(encodedImages: ImageData[]): void {
        console.log('📊 Encoding Summary:');
        console.log('═'.repeat(40));
        
        const sizeDistribution = encodedImages.reduce((acc, img) => {
            acc[img.expectedSize] = (acc[img.expectedSize] || 0) + 1;
            return acc;
        }, {} as Record<string, number>);

        Object.entries(sizeDistribution).forEach(([size, count]) => {
            console.log(`${size.padEnd(8)}: ${count} image(s)`);
        });

        const totalSizeKB = encodedImages.reduce((sum, img) => sum + img.sizeInKB, 0);
        console.log(`Total size: ${totalSizeKB}KB`);
        console.log('═'.repeat(40));
    }
}

// CLI usage
if (import.meta.url === `file://${process.argv[1]}`) {
    const args = process.argv.slice(2);
    
    if (args.length === 0) {
        console.log(`
Usage: 
  npx ts-node image-encoder.ts <image1> <image2> ... <imageN>
  npx ts-node image-encoder.ts ./images/*.jpg
  
Examples:
  npx ts-node image-encoder.ts img1.jpg img2.png img3.jpeg img4.webp img5.jpg
  npx ts-node image-encoder.ts ./test-images/sample1.jpg ./test-images/sample2.png
        `);
        process.exit(1);
    }

    // Handle glob patterns if needed (basic implementation)
    const imagePaths = args.flatMap(arg => {
        if (arg.includes('*')) {
            // Basic glob support - you might want to use a proper glob library
            const dir = path.dirname(arg);
            const _pattern = path.basename(arg); // Currently unused - for future glob implementation
            
            try {
                const files = fs.readdirSync(dir);
                return files
                    .filter(file => {
                        const ext = path.extname(file).toLowerCase();
                        return ['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif'].includes(ext);
                    })
                    .map(file => path.join(dir, file));
            } catch (error) {
                console.warn(`Could not read directory ${dir}: ${error instanceof Error ? error.message : 'Unknown error'}`);
                return [];
            }
        }
        return [arg];
    });

    ImageEncoder.saveImagesConfig(imagePaths)
        .then(() => {
            console.log('Image encoding completed successfully!');
        })
        .catch((error) => {
            console.error('Image encoding failed:', error instanceof Error ? error.message : 'Unknown error');
            process.exit(1);
        });
}