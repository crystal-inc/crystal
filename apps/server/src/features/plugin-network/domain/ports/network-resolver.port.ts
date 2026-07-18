export interface NetworkResolverPort {
  resolve(hostname: string): Promise<readonly string[]>
}
