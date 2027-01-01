// ============================================================================
// ⭐ SIMPLE RATING DISPLAY - Show average ratings in cards
// ============================================================================

import React, { useState, useEffect } from 'react';
import { Star } from 'lucide-react';

// ============================================================================
// 🌟 RATING BAR CHART COMPONENT
// ============================================================================

interface RatingBarProps {
  rating: number;
  count: number;
  total: number;
}

export const RatingBar: React.FC<RatingBarProps> = ({ rating, count, total }) => {
  const percentage = total > 0 ? (count / total) * 100 : 0;
  const barWidth = percentage;
  
  return (
    <div className="flex items-center gap-2">
      <span className="text-sm font-medium text-gray-600 w-8">{rating}★</span>
      <div className="flex-1 bg-gray-200 rounded-full h-2 relative overflow-hidden">
        <div 
          className="h-full bg-gradient-to-r from-yellow-400 to-yellow-500 rounded-full transition-all duration-500"
          style={{ width: `${barWidth}%` }}
        />
      </div>
      <span className="text-xs text-gray-500 w-8 text-right">
        {count} ({percentage.toFixed(1)}%)
      </span>
    </div>
  );
};

// ============================================================================
// 🌟 ENHANCED RATING DISPLAY COMPONENT
// ============================================================================

interface EnhancedRatingDisplayProps {
  entityType: 'doctor' | 'hospital';
  entityId: string;
  size?: 'sm' | 'md' | 'lg';
  showDistribution?: boolean;
}

export const EnhancedRatingDisplay: React.FC<EnhancedRatingDisplayProps> = ({ 
  entityType, 
  entityId, 
  size = 'md',
  showDistribution = false 
}) => {
  const [ratingData, setRatingData] = useState<{
    averageRating: number;
    totalReviews: number;
    ratingDistribution: any;
  }>({
    averageRating: 0,
    totalReviews: 0,
    ratingDistribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
  });
  const [loading, setLoading] = useState(true);

  const fetchRating = async () => {
    try {
      const response = await fetch(
        `/api/ratings?entityType=${entityType}&entityId=${entityId}`,
        { cache: 'no-store' }
      );
      const result = await response.json();
      const data = result?.data ?? result;
      if (data && typeof data.averageRating === 'number') {
        setRatingData({
          averageRating: data.averageRating,
          totalReviews: Number(data.totalReviews) || 0,
          ratingDistribution: data.ratingDistribution || { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
        });
      }
    } catch (error) {
      console.error('Failed to fetch rating:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRating();
  }, [entityType, entityId]);

  useEffect(() => {
    const handler = (e: any) => {
      const d = e?.detail;
      if (!d) return;
      if (d.entityType === entityType && String(d.entityId) === String(entityId)) {
        setLoading(true);
        fetchRating();
      }
    };
    window.addEventListener('rating:updated', handler as EventListener);

    let bc: BroadcastChannel | null = null;
    const onMsg = (msg: MessageEvent) => {
      const d = msg?.data || {};
      if (d.type === 'rating:updated' && d.entityType === entityType && String(d.entityId) === String(entityId)) {
        setLoading(true);
        fetchRating();
      }
    };
    try {
      bc = new BroadcastChannel('entity_updates');
      bc.addEventListener('message', onMsg as EventListener);
    } catch {}

    const onStorage = (ev: StorageEvent) => {
      try {
        if (ev.key === 'entity_updated' && ev.newValue) {
          const d = JSON.parse(ev.newValue);
          if (d.type === 'rating:updated' && d.entityType === entityType && String(d.entityId) === String(entityId)) {
            setLoading(true);
            fetchRating();
          }
        }
      } catch {}
    };
    window.addEventListener('storage', onStorage);

    return () => {
      window.removeEventListener('rating:updated', handler as EventListener);
      window.removeEventListener('storage', onStorage);
      try { bc && bc.removeEventListener('message', onMsg as EventListener); } catch {}
      try { bc && bc.close && bc.close(); } catch {}
    };
  }, [entityType, entityId]);

  const sizeClasses = {
    sm: 'w-3 h-3',
    md: 'w-4 h-4', 
    lg: 'w-5 h-5'
  };

  if (loading) {
    return (
      <div className="flex items-center gap-1">
        <div className={`${sizeClasses[size]} bg-gray-200 rounded-full animate-pulse`}></div>
        <span className="text-[10px] md:text-xs text-gray-500">...</span>
      </div>
    );
  }

  if (ratingData.totalReviews === 0) {
    return (
      <div className="flex items-center gap-1.5" aria-label="No patient reviews yet">
        {[1,2,3,4,5].map((n) => <Star key={n} className={`${sizeClasses[size]} text-slate-300`} />)}
        <span className="text-xs font-medium text-slate-600">No patient reviews yet</span>
      </div>
    );
  }

  // Very compact mode for small size (used in card grids)
  if (size === 'sm') {
    return (
      <div className="flex flex-wrap items-center gap-1.5" aria-label={`Rated ${ratingData.averageRating.toFixed(1)} out of 5 from ${ratingData.totalReviews} reviews`}>
        <span className="flex">
          {[1,2,3,4,5].map((n) => (
            <Star key={n} className={`${sizeClasses[size]} ${n <= Math.round(ratingData.averageRating) ? 'fill-amber-500 text-amber-500' : 'text-slate-300'}`} />
          ))}
        </span>
        <span className="text-sm font-bold text-slate-900">{ratingData.averageRating.toFixed(1)}</span>
        <span className="text-xs font-medium text-slate-600">· {ratingData.totalReviews} patient review{ratingData.totalReviews === 1 ? '' : 's'}</span>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {/* Rating Display */}
      <div className="flex items-center gap-2">
        <div className="flex">
          {[...Array(5)].map((_, i) => (
            <Star
              key={i}
              className={`${sizeClasses[size]} ${
                i < Math.min(5, Math.max(0, Math.round(ratingData.averageRating))) 
                  ? 'fill-yellow-400 text-yellow-400' 
                  : 'text-gray-300'
              }`}
            />
          ))}
        </div>
        <div className="flex flex-col">
          <span className="text-sm font-bold text-gray-900">
            {ratingData.averageRating.toFixed(1)}
          </span>
          <span className="text-xs text-gray-500">
            ({ratingData.totalReviews} reviews)
          </span>
        </div>
      </div>

      {/* Rating Distribution */}
      {showDistribution && ratingData.totalReviews > 0 && (
        <div className="space-y-1">
          {Object.entries(ratingData.ratingDistribution).sort((a, b) => Number(b[0]) - Number(a[0])).map(([rating, count]) => (
            <RatingBar
              key={rating}
              rating={Number(rating)}
              count={Number(count)}
              total={ratingData.totalReviews}
            />
          ))}
        </div>
      )}
    </div>
  );
};
