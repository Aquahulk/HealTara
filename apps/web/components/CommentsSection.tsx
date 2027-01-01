'use client';
// ============================================================================
// 💬 COMMENT SYSTEM COMPONENTS - Real-time Comments for Subdomain Sites
// ============================================================================
// Display patient comments, ratings, and replies with interactive features
// ============================================================================

import React, { useState, useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Star, MessageSquare, ThumbsUp, ThumbsDown, Flag, Reply, MoreHorizontal } from 'lucide-react';
import { EnhancedRatingDisplay } from './SimpleRatingDisplay';
import { useRatingUpdates } from '@/context/RealtimeContext';
import { apiClient } from '@/lib/api';

const authHeaders = (): Record<string, string> => {
  const token = apiClient.getStoredToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
};

// ============================================================================
// 🌟 RATING DISPLAY COMPONENT
// ============================================================================

interface RatingDisplayProps {
  rating: number;
  showValue?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

export const RatingDisplay: React.FC<RatingDisplayProps> = ({ 
  rating, 
  showValue = true, 
  size = 'md' 
}) => {
  const sizeClasses = {
    sm: 'w-3 h-3',
    md: 'w-4 h-4', 
    lg: 'w-5 h-5'
  };

  return (
    <div className="flex items-center gap-1">
      <div className="flex">
        {[...Array(5)].map((_, i) => (
          <Star
            key={i}
            className={`${sizeClasses[size]} ${
              i < Math.min(5, Math.max(0, Math.round(rating)))
                ? 'fill-yellow-400 text-yellow-400'
                : 'text-gray-300'
            }`}
          />
        ))}
      </div>
      {showValue && (
        <span className="text-sm font-medium text-gray-700 ml-1">
          {Math.min(5, Math.max(0, rating)).toFixed(1)}
        </span>
      )}
    </div>
  );
};

// ============================================================================
// 💬 COMMENT CARD COMPONENT
// ============================================================================

interface CommentCardProps {
  comment: any;
  onReply?: (commentId: string) => void;
  onReact?: (commentId: string, reaction: string) => void;
  onDelete?: (commentId: string) => void;
  isReply?: boolean;
}

export const CommentCard: React.FC<CommentCardProps> = ({
  comment,
  onReply,
  onReact,
  onDelete,
  isReply = false
}) => {
  const { user } = useAuth();
  const isOwn = !!user && comment.user_id != null && Number(comment.user_id) === Number(user.id);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showReplyForm, setShowReplyForm] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleReply = async () => {
    if (!replyText.trim()) return;
    
    setIsSubmitting(true);
    try {
      const response = await fetch('/api/comments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ commentId: comment.id, comment: replyText }),
      });

      if (response.ok) {
        setReplyText('');
        setShowReplyForm(false);
        if (onReply) onReply(comment.id);
      } else {
        const result = await response.json().catch(() => ({}));
        setActionError(result.error || result.message || 'Please login to reply.');
      }
    } catch (error) {
      console.error('Failed to post reply:', error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReaction = async (reactionType: string) => {
    try {
      const response = await fetch('/api/comments', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ commentId: comment.id, reactionType }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        setActionError(result.error || result.message || 'Please login to react.');
        return;
      }
      if (onReact) onReact(comment.id, reactionType);
    } catch (error) {
      console.error('Failed to add reaction:', error);
    }
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
  };

  return (
    <div className={`bg-white rounded-lg border ${isReply ? 'border-gray-100' : 'border-gray-200'} p-4 ${isReply ? 'ml-8' : ''}`}>
      {/* Comment Header */}
      <div className="flex items-start justify-between mb-3">
        <div className="flex items-center gap-3">
          {/* User Avatar */}
          <div className="w-8 h-8 bg-gradient-to-br from-blue-400 to-purple-500 rounded-full flex items-center justify-center text-white font-semibold text-sm">
            {(comment.name || 'A').charAt(0).toUpperCase()}
          </div>
          
          {/* User Info */}
          <div>
            <div className="font-medium text-gray-900">{comment.name || 'Anonymous'}</div>
            <div className="text-sm text-gray-500">{formatDate(comment.created_at)}</div>
          </div>
        </div>

        {/* Actions Dropdown */}
        <div className="relative">
          <button className="text-gray-400 hover:text-gray-600">
            <MoreHorizontal className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Rating */}
      {comment.rating && (
        <div className="mb-3">
          <RatingDisplay rating={comment.rating} size="sm" />
        </div>
      )}

      {/* Comment Content */}
      <div className="text-gray-700 mb-3 leading-relaxed">
        {comment.comment}
      </div>

      {/* Verified Badge */}
      {comment.is_verified && (
        <div className="inline-flex items-center bg-green-50 text-green-700 px-2 py-1 rounded-md text-xs font-medium mb-3">
          <Flag className="w-3 h-3 mr-1" />
          Verified Review
        </div>
      )}

      {/* Comment Actions */}
      <div className="flex items-center gap-4 text-sm">
        {/* Reply Button */}
        <button
          onClick={() => setShowReplyForm(!showReplyForm)}
          className="flex items-center gap-1 text-blue-600 hover:text-blue-700 font-medium"
        >
          <Reply className="w-3 h-3" />
          Reply
        </button>

        {/* Helpful/Not Helpful */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => handleReaction('helpful')}
            className="flex items-center gap-1 text-gray-500 hover:text-green-600"
          >
            <ThumbsUp className="w-3 h-3" />
            Helpful
          </button>
          
          <button
            onClick={() => handleReaction('not_helpful')}
            className="flex items-center gap-1 text-gray-500 hover:text-red-600"
          >
            <ThumbsDown className="w-3 h-3" />
            Not Helpful
          </button>
        </div>

        {/* Reply Count */}
        {comment.reply_count > 0 && (
          <div className="text-gray-500">
            {comment.reply_count} {comment.reply_count === 1 ? 'Reply' : 'Replies'}
          </div>
        )}

        {/* Delete own review */}
        {isOwn && (
          <button
            onClick={async () => {
              if (!window.confirm('Delete your review?')) return;
              const response = await fetch(`/api/comments?id=${comment.id}`, {
                method: 'DELETE',
                headers: { ...authHeaders() },
              });
              if (response.ok) {
                if (onDelete) onDelete(comment.id);
                else if (onReply) onReply(comment.id);
              } else {
                const result = await response.json().catch(() => ({}));
                setActionError(result.error || result.message || 'Could not delete review.');
              }
            }}
            className="text-red-600 hover:text-red-700 font-medium"
          >
            Delete my review
          </button>
        )}
      </div>
      {actionError && <p className="mt-2 text-xs text-red-600">{actionError}</p>}

      {/* Reply Form */}
      {showReplyForm && (
        <div className="mt-4 p-3 bg-gray-50 rounded-lg">
          <textarea
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            placeholder="Write your reply..."
            className="w-full p-2 border border-gray-300 rounded-md resize-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            rows={3}
          />
          <div className="mt-2 flex justify-end gap-2">
            <button
              onClick={() => setShowReplyForm(false)}
              className="px-3 py-1 text-gray-600 hover:text-gray-800"
            >
              Cancel
            </button>
            <button
              onClick={handleReply}
              disabled={isSubmitting || !replyText.trim()}
              className="px-4 py-1 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSubmitting ? 'Posting...' : 'Post Reply'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// 💬 COMMENT FORM COMPONENT - Add New Comment
// ============================================================================

interface CommentFormProps {
  entityType: 'doctor' | 'hospital';
  entityId: string;
  onCommentPosted?: (comment: any) => void;
}

export const CommentForm: React.FC<CommentFormProps> = ({ 
  entityType, 
  entityId, 
  onCommentPosted 
}) => {
  const { user } = useAuth();
  const [formData, setFormData] = useState({
    rating: 5,
    comment: ''
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const deriveNameFromEmail = (email?: string) => {
    if (!email) return 'Anonymous';
    const base = email.split('@')[0] || '';
    if (!base) return 'Anonymous';
    return base.replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      setFormError('Please login to post a review');
      return;
    }
    if (!formData.comment.trim()) {
      setFormError('Please enter your review');
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch('/api/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          entityType,
          entityId,
          rating: formData.rating,
          comment: formData.comment
        }),
      });

      if (response.ok) {
        const result = await response.json();
        setFormData({ rating: 5, comment: '' });
        if (onCommentPosted) onCommentPosted(result.data);
      } else {
        const result = await response.json();
        setFormError(result.error || result.message || result.detail || 'Failed to post review. Please try again.');
      }
    } catch (error) {
      console.error('Failed to post comment:', error);
      setFormError('Failed to post review. Please try again later.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="bg-white rounded-lg border border-gray-200 p-4">
      <h3 className="text-sm font-semibold text-gray-900 mb-3">Leave a Review</h3>
      
      <form onSubmit={handleSubmit} className="space-y-3">
        {/* Signed-in user */}
        <div className="text-sm text-gray-600">
          {user ? (
            <span>Posting as <span className="font-medium">{deriveNameFromEmail(user.email)}</span></span>
          ) : (
            <span>Please login to post a review</span>
          )}
        </div>

        {/* Rating */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Rating *
          </label>
          <div className="flex items-center gap-1">
            {[1,2,3,4,5].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setFormData({ ...formData, rating: n })}
                className="p-1"
                aria-label={`Rate ${n} star${n>1?'s':''}`}
              >
                <Star className={`w-5 h-5 ${n <= formData.rating ? 'fill-yellow-400 text-yellow-400' : 'text-gray-300'}`} />
              </button>
            ))}
            <span className="ml-2 text-sm text-gray-700">{formData.rating}.0</span>
          </div>
        </div>

        {/* Comment */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Review *
          </label>
          <textarea
            value={formData.comment}
            onChange={(e) => setFormData({ ...formData, comment: e.target.value })}
            className="w-full p-2.5 border border-gray-200 rounded-lg resize-none focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm"
            placeholder="Share your experience..."
            rows={2}
            required
          />
        </div>

        {/* Submit Button */}
        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full bg-blue-600 text-white py-2 px-4 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed font-medium text-sm"
        >
          {isSubmitting ? 'Posting Review...' : 'Post / Update My Review'}
        </button>
        {formError && <p className="text-xs text-red-600">{formError}</p>}
      </form>
    </div>
  );
};

// ============================================================================
// 💬 COMMENTS SECTION COMPONENT - Main Comments Display
// ============================================================================

interface CommentsSectionProps {
  entityType: 'doctor' | 'hospital';
  entityId: string;
  entityName?: string;
}

export const CommentsSection: React.FC<CommentsSectionProps> = ({ 
  entityType, 
  entityId, 
  entityName 
}) => {
  const [comments, setComments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const loadComments = async (pageNum = 1) => {
    try {
      const response = await fetch(
        `/api/comments?entityType=${entityType}&entityId=${entityId}&page=${pageNum}&limit=10`,
        { cache: 'no-store' }
      );
      const result = await response.json();
      
      if (result.success) {
        setComments(pageNum === 1 ? result.data : [...comments, ...result.data]);
        setTotalPages(result.pagination.totalPages);
        setPage(pageNum);
      } else {
        if (pageNum === 1) setError('Reviews temporarily unavailable');
      }
    } catch (err) {
      setError('Reviews temporarily unavailable');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadComments();
  }, [entityType, entityId]);

  useRatingUpdates((payload: any) => {
    try {
      if (!payload) return;
      const match = String(payload.entityType) === String(entityType) && String(payload.entityId) === String(entityId);
      if (match) {
        loadComments(1);
      }
    } catch {}
  });

  const handleCommentPosted = (newComment: any) => {
    if (!newComment || !newComment.id) return;

    // 1. Optimistic update: Add the new comment immediately
    setComments((prevComments) => {
      // Re-posting updates the user's existing review: replace it in place.
      if (prevComments.some(c => c.id === newComment.id)) {
        return prevComments.map(c => (c.id === newComment.id ? { ...c, ...newComment } : c));
      }
      return [newComment, ...prevComments];
    });
    
    // 2. Trigger updates for rating displays
    try {
      window.dispatchEvent(new CustomEvent('rating:updated', { detail: { entityType, entityId } }));
      const bc = new BroadcastChannel('entity_updates');
      bc.postMessage({ type: 'rating:updated', entityType, entityId });
      bc.close();
    } catch {}

    // 3. Delayed background refresh to ensure DB consistency
    // We don't want to immediately overwrite the valid new comment with potentially stale data
    setTimeout(() => {
      // Only refresh if we are on the first page
      if (page === 1) {
        loadComments(1);
      }
    }, 2000); // Increased delay to 2s to be safe
  };

  const loadMoreComments = () => {
    if (page < totalPages) {
      loadComments(page + 1);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="bg-white rounded-lg border border-gray-200 p-4">
          <div className="animate-pulse">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-8 h-8 bg-gray-200 rounded-full"></div>
              <div className="flex-1">
                <div className="h-4 bg-gray-200 rounded w-24 mb-2"></div>
                <div className="h-3 bg-gray-200 rounded w-16"></div>
              </div>
            </div>
            <div className="h-3 bg-gray-200 rounded w-full mb-3"></div>
            <div className="h-3 bg-gray-200 rounded w-3/4"></div>
          </div>
        </div>
        <div className="bg-white rounded-lg border border-gray-200 p-4">
          <div className="animate-pulse">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-8 h-8 bg-gray-200 rounded-full"></div>
              <div className="flex-1">
                <div className="h-4 bg-gray-200 rounded w-24 mb-2"></div>
                <div className="h-3 bg-gray-200 rounded w-16"></div>
              </div>
            </div>
            <div className="h-3 bg-gray-200 rounded w-full mb-3"></div>
            <div className="h-3 bg-gray-200 rounded w-3/4"></div>
          </div>
        </div>
        <div className="bg-white rounded-lg border border-gray-200 p-4">
          <div className="animate-pulse">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-8 h-8 bg-gray-200 rounded-full"></div>
              <div className="flex-1">
                <div className="h-4 bg-gray-200 rounded w-24 mb-2"></div>
                <div className="h-3 bg-gray-200 rounded w-16"></div>
              </div>
            </div>
            <div className="h-3 bg-gray-200 rounded w-full mb-3"></div>
            <div className="h-3 bg-gray-200 rounded w-3/4"></div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-bold text-gray-900">Patient Reviews</h3>
          {entityName && <div className="text-xs text-gray-500">{entityName}</div>}
        </div>
        <div className="bg-blue-50 px-3 py-1.5 rounded-lg border border-blue-100">
          <EnhancedRatingDisplay entityType={entityType} entityId={entityId} size="md" showDistribution={false} />
        </div>
      </div>

      <CommentForm 
        entityType={entityType}
        entityId={entityId}
        onCommentPosted={handleCommentPosted}
      />

      {error && (
        <div className="bg-gray-50 border border-gray-200 rounded-lg p-3 text-center">
          <p className="text-gray-500 text-sm">{error}</p>
          <button
            onClick={() => loadComments()}
            className="mt-2 text-red-600 hover:text-red-800 underline"
          >
            Try Again
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-4">
          <div className="bg-white rounded-lg border border-gray-200 p-4">
            <div className="animate-pulse">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-8 h-8 bg-gray-200 rounded-full"></div>
                <div className="flex-1">
                  <div className="h-4 bg-gray-200 rounded w-24 mb-2"></div>
                  <div className="h-3 bg-gray-200 rounded w-16"></div>
                </div>
              </div>
              <div className="h-3 bg-gray-200 rounded w-full mb-3"></div>
              <div className="h-3 bg-gray-200 rounded w-3/4"></div>
            </div>
          </div>
          <div className="bg-white rounded-lg border border-gray-200 p-4">
            <div className="animate-pulse">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-8 h-8 bg-gray-200 rounded-full"></div>
                <div className="flex-1">
                  <div className="h-4 bg-gray-200 rounded w-24 mb-2"></div>
                  <div className="h-3 bg-gray-200 rounded w-16"></div>
                </div>
              </div>
              <div className="h-3 bg-gray-200 rounded w-full mb-3"></div>
              <div className="h-3 bg-gray-200 rounded w-3/4"></div>
            </div>
          </div>
        </div>
      ) : comments.length > 0 ? (
        <div className="space-y-4">
          {comments.map((comment) => (
            <CommentCard
              key={comment.id}
              comment={comment}
              onReply={() => {
                loadComments(1); // Refresh to show the new reply
              }}
              onReact={(commentId, reaction) => {
                console.log('React:', commentId, reaction);
              }}
            />
          ))}
        </div>
      ) : (
        <div className="text-center py-8">
          <MessageSquare className="w-12 h-12 text-gray-400 mx-auto mb-4" />
          <p className="text-gray-600">No reviews yet</p>
          <p className="text-sm text-gray-500">
            Be the first to share your experience!
          </p>
        </div>
      )}

      {page < totalPages && (
        <div className="text-center">
          <button
            onClick={loadMoreComments}
            className="px-6 py-2 bg-gray-100 text-gray-700 rounded-md hover:bg-gray-200"
          >
            Load More Reviews
          </button>
        </div>
      )}
    </div>
  );
};
