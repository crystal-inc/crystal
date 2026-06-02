import type { Identity, ProviderId, User, UserId } from '../../domain/auth.types'
import type {
  CreateUserInput,
  UpdateUserInput,
  UserRepositoryPort,
} from '../../domain/ports/user-repository.port'

/**
 * In-memory `UserRepositoryPort` — placeholder for the prod Postgres/Prisma adapter. Kept as a stub
 * (NOT a working map) so account persistence isn't accidentally exercised before the schema exists.
 *
 * SKELETON: throws `not implemented`.
 */
export function createInMemoryUserRepository(): UserRepositoryPort {
  return {
    findById(_id: UserId): Promise<User | null> {
      throw new Error('userRepository.findById: not implemented')
    },
    findByEmail(_email: string): Promise<User | null> {
      throw new Error('userRepository.findByEmail: not implemented')
    },
    findByIdentity(_provider: ProviderId, _subject: string): Promise<User | null> {
      throw new Error('userRepository.findByIdentity: not implemented')
    },
    create(_input: CreateUserInput): Promise<User> {
      throw new Error('userRepository.create: not implemented')
    },
    update(_id: UserId, _patch: UpdateUserInput): Promise<User> {
      throw new Error('userRepository.update: not implemented')
    },
    linkIdentity(_identity: Identity): Promise<void> {
      throw new Error('userRepository.linkIdentity: not implemented')
    },
    listIdentities(_userId: UserId): Promise<readonly Identity[]> {
      throw new Error('userRepository.listIdentities: not implemented')
    },
  }
}
