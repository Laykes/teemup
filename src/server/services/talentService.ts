import {
  canAllocateTalent,
  computeAccountProgress,
  sanitizeTalentRanks,
  type AccountProgressSummary,
  type TalentRanks,
} from '../../shared/talents.js';
import { ServiceError } from './errors.js';
import type {
  IStorageRepository,
  PublicAccountProfile,
} from './storageRepository.js';
import { toPublicProfile } from './storageRepository.js';

export interface TalentMutationResult {
  profile: PublicAccountProfile;
  accountProgress: AccountProgressSummary;
}

export class TalentService {
  constructor(private readonly repo: IStorageRepository) {}

  public async getAccountTalents(
    userId: string
  ): Promise<{ globalXp: number; talentRanks: TalentRanks } | null> {
    const account = await this.repo.getAccountById(userId);
    if (!account) return null;
    return {
      globalXp: account.globalXp ?? 0,
      talentRanks: sanitizeTalentRanks(account.talentRanks),
    };
  }

  public async allocateTalent(
    userId: string,
    talentId: string
  ): Promise<TalentMutationResult> {
    if (typeof talentId !== 'string' || talentId.trim().length === 0) {
      throw new ServiceError(
        'INVALID_TALENT_ID',
        'A valid talentId is required.',
        400
      );
    }

    return this.repo.transaction(async (tx) => {
      const account = await tx.getAccountById(userId);
      if (!account) {
        throw new ServiceError(
          'ACCOUNT_NOT_FOUND',
          'User account not found.',
          404
        );
      }

      const currentRanks = sanitizeTalentRanks(account.talentRanks);
      const globalXp = account.globalXp ?? 0;
      const check = canAllocateTalent(talentId, currentRanks, globalXp);
      if (!check.ok) {
        throw new ServiceError(
          check.code ?? 'TALENT_ALLOCATION_DENIED',
          check.reason ?? 'Cannot allocate this talent.',
          400
        );
      }

      currentRanks[talentId] = (currentRanks[talentId] ?? 0) + 1;
      account.talentRanks = currentRanks;
      await tx.updateAccount(account);

      return {
        profile: toPublicProfile(account),
        accountProgress: computeAccountProgress(globalXp, currentRanks),
      };
    });
  }

  public async resetTalents(userId: string): Promise<TalentMutationResult> {
    return this.repo.transaction(async (tx) => {
      const account = await tx.getAccountById(userId);
      if (!account) {
        throw new ServiceError(
          'ACCOUNT_NOT_FOUND',
          'User account not found.',
          404
        );
      }

      const globalXp = account.globalXp ?? 0;
      account.talentRanks = {};
      await tx.updateAccount(account);

      return {
        profile: toPublicProfile(account),
        accountProgress: computeAccountProgress(globalXp, {}),
      };
    });
  }
}
