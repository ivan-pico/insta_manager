import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchMe } from './client';
import { accountsApi, postsApi } from './endpoints';
import type { AccountInput, Post, PostFilters, PostInput } from './types';

export const queryKeys = {
  me: ['auth', 'me'] as const,
  accounts: ['accounts'] as const,
  publishingLimit: (id: string) => ['accounts', id, 'publishing-limit'] as const,
  posts: ['posts'] as const,
  postList: (filters: PostFilters) => ['posts', 'list', filters] as const,
  post: (id: string) => ['posts', 'detail', id] as const,
};

export function useMe() {
  return useQuery({ queryKey: queryKeys.me, queryFn: fetchMe, retry: false, staleTime: 5 * 60_000 });
}

export function useAccounts() {
  return useQuery({ queryKey: queryKeys.accounts, queryFn: accountsApi.list });
}

export function usePublishingLimit(accountId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.publishingLimit(accountId),
    queryFn: () => accountsApi.publishingLimit(accountId),
    enabled,
    retry: false,
  });
}

export function usePosts(filters: PostFilters, enabled = true) {
  return useQuery({ queryKey: queryKeys.postList(filters), queryFn: () => postsApi.list(filters), enabled });
}

export function usePost(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.post(id ?? ''),
    queryFn: () => postsApi.get(id as string),
    enabled: Boolean(id),
  });
}

export function useSaveAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: Partial<AccountInput> }) =>
      id ? accountsApi.update(id, input) : accountsApi.create(input as AccountInput),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.accounts }),
  });
}

export function useAccountAction(kind: 'verify' | 'refreshToken' | 'remove') {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string): Promise<unknown> => accountsApi[kind](id),
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.accounts }),
  });
}

export function useSavePost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, input }: { id?: string; input: PostInput }): Promise<Post> => {
      if (!id) return postsApi.create(input);
      if (input.action === 'publish_now') {
        // Se guardan los cambios y después se lanza la publicación inmediata.
        const { action: _ignored, ...fields } = input;
        await postsApi.update(id, { ...fields, scheduledAt: null });
        return postsApi.publish(id);
      }
      return postsApi.update(id, input);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.posts }),
  });
}

export function useReschedulePost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, scheduledAt }: { id: string; scheduledAt: string }) =>
      postsApi.update(id, { scheduledAt }),
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.posts }),
  });
}

export function usePostAction(kind: 'cancel' | 'retry' | 'remove' | 'publish') {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string): Promise<unknown> => postsApi[kind](id),
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.posts }),
  });
}
