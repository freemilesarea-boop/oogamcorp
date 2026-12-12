'use client';
import { useQuery } from '@tanstack/react-query';
import { apiGet, type Paginated } from '@/lib/api';
import type { ClientDetail, ClientItem, ClientKind, ContractDetail, Contract } from './types';

type Q = Record<string, string | number | undefined>;

export const crmKeys = {
  all: ['crm'] as const,
  clients: (q: Q) => ['crm', 'clients', q] as const,
  client: (id: string) => ['crm', 'client', id] as const,
  options: () => ['crm', 'client-options'] as const,
  tags: () => ['crm', 'tags'] as const,
  units: () => ['crm', 'business-units'] as const,
  contracts: (q: Q) => ['crm', 'contracts', q] as const,
  contract: (id: string) => ['crm', 'contract', id] as const,
};

export const useClients = (q: Q) =>
  useQuery({ queryKey: crmKeys.clients(q), queryFn: () => apiGet<Paginated<ClientItem>>('/crm/clients', q), retry: false });

export const useClient = (id: string | null) =>
  useQuery({ queryKey: crmKeys.client(id ?? ''), queryFn: () => apiGet<ClientDetail>(`/crm/clients/${id}`), enabled: !!id, retry: false });

export const useClientOptions = () =>
  useQuery({
    queryKey: crmKeys.options(),
    queryFn: () => apiGet<{ id: string; name: string; kind: ClientKind }[]>('/crm/clients/options'),
    staleTime: 30_000,
    retry: false,
  });

export const useClientTags = () =>
  useQuery({ queryKey: crmKeys.tags(), queryFn: () => apiGet<{ tag: string; count: number }[]>('/crm/clients/tags'), staleTime: 60_000, retry: false });

export const useCrmBusinessUnits = () =>
  useQuery({ queryKey: crmKeys.units(), queryFn: () => apiGet<{ id: string; name: string; code: string }[]>('/crm/business-units'), staleTime: 5 * 60_000, retry: false });

export const useContracts = (q: Q) =>
  useQuery({ queryKey: crmKeys.contracts(q), queryFn: () => apiGet<Paginated<Contract>>('/crm/contracts', q), retry: false });

export const useContract = (id: string | null) =>
  useQuery({ queryKey: crmKeys.contract(id ?? ''), queryFn: () => apiGet<ContractDetail>(`/crm/contracts/${id}`), enabled: !!id, retry: false });
