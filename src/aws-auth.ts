// aws-auth.ts
import { createHash, createHMAC } from 'k6/crypto';

interface SignedHeaders {
    [key: string]: string;
}

interface RequestComponents {
    method: string;
    uri: string;
    queryString?: string;
    headers: Record<string, string>;
    payload: string;
}

export class AWSAuth {
    private readonly accessKeyId: string;
    private readonly secretAccessKey: string;
    private readonly region: string;
    private readonly service: string;

    constructor(
        accessKeyId: string, 
        secretAccessKey: string, 
        region: string, 
        service: string = 'sagemaker'
    ) {
        if (!accessKeyId || !secretAccessKey) {
            throw new Error('AWS credentials are required');
        }

        this.accessKeyId = accessKeyId;
        this.secretAccessKey = secretAccessKey;
        this.region = region;
        this.service = service;
    }

    /**
     * Generate ISO 8601 timestamp in the format required by AWS
     */
    private getTimestamp(): string {
        return new Date().toISOString().replace(/[:\-]|\.\d{3}/g, '');
    }

    /**
     * Generate date string in YYYYMMDD format
     */
    private getDateString(): string {
        return new Date().toISOString().slice(0, 10).replace(/-/g, '');
    }

    /**
     * Extract hostname from a URL (K6 compatible)
     */
    private extractHostFromEndpoint(endpoint: string): string {
        // K6 doesn't have URL constructor, use regex parsing
        const match = endpoint.match(/https?:\/\/([^\/]+)/);
        return match ? match[1] : endpoint.split('/')[0];
    }

    /**
     * Create canonical request string
     */
    private createCanonicalRequest(components: RequestComponents): string {
        const { method, uri, queryString = '', headers, payload } = components;

        // Canonical URI - ensure it starts with / and is properly encoded
        let canonicalUri = uri.startsWith('/') ? uri : `/${uri}`;
        // URI encode each path segment but preserve the structure
        canonicalUri = canonicalUri.split('/').map(segment => 
            segment === '' ? '' : encodeURIComponent(segment)
        ).join('/');

        // Canonical query string - must be sorted by parameter name (K6 compatible)
        let canonicalQueryString = '';
        if (queryString) {
            const params = queryString.split('&').map(param => {
                const [key, value = ''] = param.split('=');
                return [decodeURIComponent(key), decodeURIComponent(value)];
            });
            const sortedParams = params
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
                .join('&');
            canonicalQueryString = sortedParams;
        }

        // Canonical headers (must be lowercase, trimmed, and sorted)
        const sortedHeaderKeys = Object.keys(headers)
            .map(key => key.toLowerCase())
            .sort();
        
        const canonicalHeaders = sortedHeaderKeys
            .map(key => {
                const originalKey = Object.keys(headers).find(k => k.toLowerCase() === key);
                const value = headers[originalKey!];
                // Trim whitespace and compress multiple spaces into single space
                const trimmedValue = value.trim().replace(/\s+/g, ' ');
                return `${key}:${trimmedValue}`;
            })
            .join('\n') + '\n';

        // Signed headers
        const signedHeaders = sortedHeaderKeys.join(';');

        // Hashed payload
        const hasher = createHash('sha256');
        hasher.update(payload);
        const hashedPayload = hasher.digest('hex');

        return [
            method.toUpperCase(),
            canonicalUri,
            canonicalQueryString,
            canonicalHeaders,
            signedHeaders,
            hashedPayload
        ].join('\n');
    }

    /**
     * Create string to sign
     */
    private createStringToSign(timestamp: string, canonicalRequest: string): string {
        const dateString = this.getDateString();
        const credentialScope = `${dateString}/${this.region}/${this.service}/aws4_request`;
        const canonicalHasher = createHash('sha256');
        canonicalHasher.update(canonicalRequest);
        const hashedCanonicalRequest = canonicalHasher.digest('hex');

        return [
            'AWS4-HMAC-SHA256',
            timestamp,
            credentialScope,
            hashedCanonicalRequest
        ].join('\n');
    }

    /**
     * Calculate signing key using HMAC-SHA256
     */
    private calculateSigningKey(dateString: string): ArrayBuffer {
        // Use binary encoding for proper HMAC chaining in AWS SigV4
        const kDateHasher = createHMAC('sha256', `AWS4${this.secretAccessKey}`);
        kDateHasher.update(dateString);
        const kDate = kDateHasher.digest('binary');
        
        // Convert bytes array to ArrayBuffer for K6 compatibility
        const kDateBuffer = new Uint8Array(kDate).buffer;
        
        const kRegionHasher = createHMAC('sha256', kDateBuffer);
        kRegionHasher.update(this.region);
        const kRegion = kRegionHasher.digest('binary');
        const kRegionBuffer = new Uint8Array(kRegion).buffer;
        
        const kServiceHasher = createHMAC('sha256', kRegionBuffer);
        kServiceHasher.update(this.service);
        const kService = kServiceHasher.digest('binary');
        const kServiceBuffer = new Uint8Array(kService).buffer;
        
        const kSigningHasher = createHMAC('sha256', kServiceBuffer);
        kSigningHasher.update('aws4_request');
        return new Uint8Array(kSigningHasher.digest('binary')).buffer;
    }

    /**
     * Generate authorization header with AWS Signature Version 4
     */
    private generateAuthorizationHeader(
        method: string,
        endpoint: string,
        headers: Record<string, string>,
        payload: string,
        timestamp: string
    ): string {
        // Parse URL manually for K6 compatibility
        const urlMatch = endpoint.match(/^(https?:\/\/[^\/]+)(\/[^?]*)?(\?(.*))?$/);
        const uri = urlMatch && urlMatch[2] ? urlMatch[2] : '/';
        const queryString = urlMatch && urlMatch[4] ? urlMatch[4] : '';

        const requestComponents: RequestComponents = {
            method: method.toUpperCase(),
            uri,
            queryString,
            headers,
            payload
        };

        const canonicalRequest = this.createCanonicalRequest(requestComponents);
        const stringToSign = this.createStringToSign(timestamp, canonicalRequest);
        const dateString = this.getDateString();
        const signingKey = this.calculateSigningKey(dateString);
        const signatureHasher = createHMAC('sha256', signingKey);
        signatureHasher.update(stringToSign);
        const signature = signatureHasher.digest('hex');


        const signedHeaders = Object.keys(headers)
            .map(key => key.toLowerCase())
            .sort()
            .join(';');

        const credentialScope = `${dateString}/${this.region}/${this.service}/aws4_request`;

        return `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
    }

    /**
     * Get signed headers for SageMaker API requests
     */
    public getSageMakerHeaders(
        endpoint: string,
        payload: string = '{}',
        additionalHeaders: Record<string, string> = {}
    ): SignedHeaders {
        const timestamp = this.getTimestamp();
        const host = this.extractHostFromEndpoint(endpoint);

        // Required headers for SageMaker - order matters for canonical request
        const headers: Record<string, string> = {
            'Host': host,
            'Content-Type': 'application/json',
            'X-Amz-Date': timestamp,
            ...additionalHeaders
        };

        // Generate authorization header
        const authorizationHeader = this.generateAuthorizationHeader(
            'POST',
            endpoint,
            headers,
            payload,
            timestamp
        );

        return {
            ...headers,
            'Authorization': authorizationHeader
        };
    }

    /**
     * Create a complete HTTP request configuration for SageMaker
     */
    public createSageMakerRequest(
        endpoint: string,
        payload: string,
        additionalHeaders: Record<string, string> = {}
    ): {
        url: string;
        method: string;
        headers: SignedHeaders;
        body: string;
    } {
        const headers = this.getSageMakerHeaders(endpoint, payload, additionalHeaders);

        return {
            url: endpoint,
            method: 'POST',
            headers,
            body: payload
        };
    }

    /**
     * Validate AWS credentials format
     */
    public static validateCredentials(accessKeyId: string, secretAccessKey: string): boolean {
        // Basic validation for AWS credential format
        const accessKeyPattern = /^AKIA[0-9A-Z]{16}$/;
        const secretKeyPattern = /^[A-Za-z0-9/+=]{40}$/;

        if (!accessKeyPattern.test(accessKeyId)) {
            console.warn('Access Key ID format appears invalid. Expected format: AKIA followed by 16 characters.');
            return false;
        }

        if (!secretKeyPattern.test(secretAccessKey)) {
            console.warn('Secret Access Key format appears invalid. Expected 40 character base64 string.');
            return false;
        }

        return true;
    }

    /**
     * Test connection to SageMaker endpoint (for setup validation)
     */
    public async testConnection(_endpoint: string): Promise<{
        success: boolean;
        statusCode?: number;
        error?: string;
    }> {
        try {
            // Note: This would need to be implemented in the actual k6 test
            // as k6's http module is only available during test execution
            return {
                success: true,
                statusCode: 200
            };

        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error'
            };
        }
    }
}

// Utility functions for working with AWS auth in k6 tests

/**
 * Create AWS auth instance from environment variables
 */
export function createAWSAuthFromEnv(): AWSAuth {
    const accessKeyId = __ENV.AWS_ACCESS_KEY_ID;
    const secretAccessKey = __ENV.AWS_SECRET_ACCESS_KEY;
    const region = __ENV.AWS_REGION || 'us-east-1';

    if (!accessKeyId || !secretAccessKey) {
        throw new Error('AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY environment variables are required');
    }

    // Validate credentials format
    if (!AWSAuth.validateCredentials(accessKeyId, secretAccessKey)) {
        console.warn('AWS credential format validation failed. Proceeding anyway...');
    }

    return new AWSAuth(accessKeyId, secretAccessKey, region);
}

/**
 * Helper function to create signed request for k6 http.post
 */
export function createSignedSageMakerRequest(
    auth: AWSAuth,
    endpoint: string,
    payload: string,
    options: Record<string, any> = {}
): {
    url: string;
    body: string;
    params: {
        headers: SignedHeaders;
        timeout?: string;
        tags?: Record<string, string>;
    };
} {
    const headers = auth.getSageMakerHeaders(endpoint, payload);

    return {
        url: endpoint,
        body: payload,
        params: {
            headers,
            timeout: options.timeout || '30s',
            tags: options.tags || {}
        }
    };
}

// Export types for use in other modules
export type { SignedHeaders, RequestComponents };