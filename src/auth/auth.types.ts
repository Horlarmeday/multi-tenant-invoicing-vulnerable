export interface AuthUser {
  userId: string;
  organizationId: string;
  role: 'owner' | 'member';
}

export interface JwtPayload {
  sub: string;
  org: string;
  role: 'owner' | 'member';
}

export interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  user?: AuthUser;
}
