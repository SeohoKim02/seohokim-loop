export interface ProviderRequest {
  userRequest: string;
  stepTitle: string;
  objective?: string;
  previousOutputs: readonly string[];
  isFinalStep: boolean;
}

export interface ProviderResponse {
  output: string;
}

export interface AIProvider {
  readonly id: string;
  readonly displayName: string;
  execute(request: ProviderRequest): Promise<ProviderResponse>;
  // Optional: implementations verify their own connection without returning model output.
  testConnection?(): Promise<void>;
}
