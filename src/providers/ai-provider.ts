export interface ProviderRequest {
  userRequest: string;
  stepTitle: string;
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
}
