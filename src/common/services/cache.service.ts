import { Injectable } from '@nestjs/common';
import { LoggerService } from './logger.service';

interface CacheItem {
  value: any;
  expiresAt: number;
  createdAt: number;
  accessCount: number;
  lastAccessed: number;
}

interface CacheStats {
  totalKeys: number;
  totalMemoryUsage: number;
  hitRate: number;
  hits: number;
  misses: number;
  evictions: number;
}

@Injectable()
export class CacheService {
  private cache = new Map<string, CacheItem>();
  private readonly maxSize: number;
  private readonly cleanupInterval: NodeJS.Timeout;
  private stats = {
    hits: 0,
    misses: 0,
    evictions: 0,
  };

  constructor(
    private logger?: LoggerService,
    maxSize = 1000
  ) {
    this.maxSize = maxSize;

    this.cleanupInterval = setInterval(() => {
      this.cleanupExpired();
    }, 5 * 60 * 1000);

    this.logger?.log('Cache service initialized', {
      operation: 'cache_init',
      metadata: { maxSize }
    });
  }

  async set(key: string, value: any, ttlSeconds = 300): Promise<void> {
    try {
      if (!key || typeof key !== 'string') {
        throw new Error('Invalid cache key');
      }

      const now = Date.now();
      const expiresAt = now + ttlSeconds * 1000;
      const clonedValue = JSON.parse(JSON.stringify(value));

      if (this.cache.size >= this.maxSize && !this.cache.has(key)) {
        this.evictLRU();
      }

      this.cache.set(key, {
        value: clonedValue,
        expiresAt,
        createdAt: now,
        accessCount: 0,
        lastAccessed: now,
      });

      this.logger?.debug('Cache item set', {
        operation: 'cache_set',
        metadata: { key, ttlSeconds }
      });
    } catch (error) {
      this.logger?.error('Failed to set cache item', error as Error, {
        operation: 'cache_set',
        metadata: { key }
      });
      throw error;
    }
  }

  async get<T>(key: string): Promise<T | null> {
    try {
      const item = this.cache.get(key);

      if (!item) {
        this.stats.misses++;
        return null;
      }

      if (item.expiresAt < Date.now()) {
        this.cache.delete(key);
        this.stats.misses++;
        return null;
      }

      item.accessCount++;
      item.lastAccessed = Date.now();
      this.stats.hits++;

      return JSON.parse(JSON.stringify(item.value)) as T;
    } catch (error) {
      this.logger?.error('Failed to get cache item', error as Error, {
        operation: 'cache_get',
        metadata: { key }
      });
      this.stats.misses++;
      return null;
    }
  }

  async delete(key: string): Promise<boolean> {
    const existed = this.cache.delete(key);
    
    if (existed) {
      this.logger?.debug('Cache item deleted', {
        operation: 'cache_delete',
        metadata: { key }
      });
    }
    
    return existed;
  }

  async clear(): Promise<void> {
    const size = this.cache.size;
    this.cache.clear();
    this.stats = { hits: 0, misses: 0, evictions: 0 };
    
    this.logger?.log('Cache cleared', {
      operation: 'cache_clear',
      metadata: { clearedItems: size }
    });
  }

  async has(key: string): Promise<boolean> {
    const item = this.cache.get(key);
    
    if (!item) {
      return false;
    }

    if (item.expiresAt < Date.now()) {
      this.cache.delete(key);
      return false;
    }

    return true;
  }

  async mget<T>(keys: string[]): Promise<(T | null)[]> {
    return Promise.all(keys.map(key => this.get<T>(key)));
  }

  async mset(items: Array<{ key: string; value: any; ttlSeconds?: number }>): Promise<void> {
    await Promise.all(
      items.map(item => this.set(item.key, item.value, item.ttlSeconds))
    );
  }

  getStats(): CacheStats {
    const totalHits = this.stats.hits;
    const totalMisses = this.stats.misses;
    const totalRequests = totalHits + totalMisses;
    
    return {
      totalKeys: this.cache.size,
      totalMemoryUsage: this.estimateMemoryUsage(),
      hitRate: totalRequests > 0 ? totalHits / totalRequests : 0,
      hits: totalHits,
      misses: totalMisses,
      evictions: this.stats.evictions,
    };
  }

  private cleanupExpired(): void {
    const now = Date.now();
    let cleaned = 0;

    for (const [key, item] of this.cache.entries()) {
      if (item.expiresAt < now) {
        this.cache.delete(key);
        cleaned++;
      }
    }

    if (cleaned > 0) {
      this.logger?.debug('Cleaned up expired cache items', {
        operation: 'cache_cleanup',
        metadata: { cleanedItems: cleaned }
      });
    }
  }

  private evictLRU(): void {
    let oldestKey: string | null = null;
    let oldestAccess = Date.now();

    for (const [key, item] of this.cache.entries()) {
      if (item.lastAccessed < oldestAccess) {
        oldestAccess = item.lastAccessed;
        oldestKey = key;
      }
    }

    if (oldestKey) {
      this.cache.delete(oldestKey);
      this.stats.evictions++;
      
      this.logger?.debug('Evicted LRU cache item', {
        operation: 'cache_evict',
        metadata: { evictedKey: oldestKey }
      });
    }
  }

  private estimateMemoryUsage(): number {
    let totalSize = 0;
    
    for (const [key, item] of this.cache.entries()) {
      totalSize += key.length * 2;
      totalSize += JSON.stringify(item.value).length * 2;
      totalSize += 64;
    }
    
    return totalSize;
  }

  onDestroy(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
    }
    this.clear();
    
    this.logger?.log('Cache service destroyed', {
      operation: 'cache_destroy'
    });
  }
} 