import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchMe } from './client';
import { accountsApi, commentsApi, instagramMediaApi, mediaApi, postsApi, storageApi } from './endpoints';
import type { AccountInput, CommentSource, Post, PostFilters, PostInput } from './types';

export const queryKeys = {
  me: ['auth', 'me'] as const,
  accounts: ['accounts'] as const,
  publishingLimit: (id: string) => ['accounts', id, 'publishing-limit'] as const,
  accountUsage: (id: string) => ['accounts', id, 'usage'] as const,
  posts: ['posts'] as const,
  postList: (filters: PostFilters) => ['posts', 'list', filters] as const,
  instagramMedia: (filters: object) => ['posts', 'instagram', filters] as const,
  post: (id: string) => ['posts', 'detail', id] as const,
  comments: (src: CommentSource) => ['comments', src.kind, src.id] as const,
  media: (id: string) => ['media', id] as const,
  storage: ['storage'] as const,
  cleanupPreview: (days: number) => ['storage', 'cleanup-preview', days] as const,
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

/** Publicaciones pendientes y medios que se perderían al borrar la cuenta (solo se consulta si `enabled`). */
export function useAccountUsage(accountId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.accountUsage(accountId),
    queryFn: () => accountsApi.usage(accountId),
    enabled,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
}

export function usePosts(filters: PostFilters, enabled = true) {
  return useQuery({
    queryKey: queryKeys.postList(filters),
    queryFn: () => postsApi.list(filters),
    enabled,
    // Mientras haya algo publicándose se consulta el resultado (el servidor publica en segundo plano).
    refetchInterval: (query) => (query.state.data?.some((p) => p.status === 'publishing') ? 2000 : false),
  });
}

/** Publicaciones de Instagram sincronizadas (solo lectura). Cuelgan de ['posts'] para invalidarse con ellas. */
export function useInstagramPosts(filters: { accountId?: string; from?: string; to?: string }, enabled = true) {
  return useQuery({
    queryKey: queryKeys.instagramMedia(filters),
    queryFn: () => instagramMediaApi.list(filters),
    enabled,
  });
}

/** Una publicación sincronizada de Instagram por su id. */
export function useInstagramPost(id: string | undefined) {
  return useQuery({
    queryKey: ['posts', 'instagram-detail', id ?? ''] as const,
    queryFn: () => instagramMediaApi.get(id as string),
    enabled: Boolean(id),
  });
}

export function useSyncMedia() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => accountsApi.syncMedia(id),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.accounts });
      void qc.invalidateQueries({ queryKey: queryKeys.posts });
    },
  });
}

export function usePost(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.post(id ?? ''),
    queryFn: () => postsApi.get(id as string),
    enabled: Boolean(id),
    refetchInterval: (query) => (query.state.data?.post.status === 'publishing' ? 2000 : false),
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
      // PATCH con `action` guarda los cambios y cambia de estado en una sola petición
      // (también con `publish_now`: el servidor valida y lanza la publicación).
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

/** Uso de disco y medios (se refresca cada 5 minutos para el aviso de la cabecera). */
export function useStorage() {
  return useQuery({
    queryKey: queryKeys.storage,
    queryFn: storageApi.info,
    refetchInterval: 5 * 60_000,
    retry: false,
    staleTime: 60_000,
  });
}

export function useCleanupPreview(days: number | null) {
  return useQuery({
    queryKey: queryKeys.cleanupPreview(days ?? 0),
    queryFn: () => storageApi.preview(days as number),
    enabled: days !== null,
    staleTime: 0,
    gcTime: 0,
  });
}

export function useCleanup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ days, ids }: { days: number; ids: string[] }) => storageApi.cleanup(days, ids),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.storage });
      void qc.invalidateQueries({ queryKey: queryKeys.posts });
    },
  });
}

/** Borra una publicación en Instagram (sincronizada o creada en la app) y refresca los listados. */
export function useDeleteOnInstagram() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, id }: { kind: 'instagram-media' | 'posts'; id: string }) =>
      kind === 'posts' ? postsApi.deleteOnInstagram(id) : instagramMediaApi.remove(id),
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.posts }),
  });
}

/** Miniatura de un medio de la app (solo se consulta si `enabled`). */
export function useMedia(id: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.media(id ?? ''),
    queryFn: () => mediaApi.get(id as string),
    enabled: enabled && Boolean(id),
    retry: false,
  });
}

/** Comentarios de una publicación, paginados por cursor. */
export function useComments(src: CommentSource, enabled = true) {
  return useInfiniteQuery({
    queryKey: queryKeys.comments(src),
    queryFn: ({ pageParam }) => commentsApi.list(src, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextAfter,
    enabled,
    retry: false,
    staleTime: 15_000,
  });
}

export function useCommentAction(src: CommentSource) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: queryKeys.comments(src) });
  return {
    reply: useMutation({
      mutationFn: ({ commentId, message }: { commentId: string; message: string }) => commentsApi.reply(src, commentId, message),
      onSuccess: refresh,
    }),
    setHidden: useMutation({
      mutationFn: ({ commentId, hidden }: { commentId: string; hidden: boolean }) => commentsApi.setHidden(src, commentId, hidden),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (commentId: string) => commentsApi.remove(src, commentId),
      onSuccess: refresh,
    }),
  };
}
