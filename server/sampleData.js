export const SAMPLE_STUDY_NOTES = [
  {
    filename: 'Distributed_Systems_Study_Notes.md',
    content: `# Distributed Systems & Consensus Notes

## 1. CAP Theorem and PACELC
In distributed data stores, the CAP theorem states that during a network partition (P), a system must choose between Consistency (C) and Availability (A). Consistency means every read receives the most recent write or an error. Availability means every request receives a non-error response without guaranteeing it contains the most recent write.

The PACELC theorem extends CAP: if there is a Partition (P), how does the system trade off Availability (A) and Consistency (C); Else (E), when the network is running normally, how does the system trade off Latency (L) and Consistency (C)? For example, DynamoDB and Cassandra are typically PA/EL systems by default, favoring availability and low latency, whereas Spanner is PC/EC.

## 2. Raft Consensus Algorithm
Raft is a consensus algorithm designed to be easier to understand than Paxos while offering equivalent fault tolerance. A Raft cluster elects a single distinguished leader who manages the replicated log. Raft decomposes consensus into three subproblems: leader election, log replication, and safety.

During leader election, followers wait for periodic heartbeats from the leader. If an election timeout expires without receiving a heartbeat, a follower increments its current term, transitions to candidate state, votes for itself, and sends RequestVote RPCs to other nodes. A candidate wins election if it receives votes from a majority (quorum) of nodes in the cluster.

## 3. Replication Strategies & Quorum Reads/Writes
In leaderless replication (such as Amazon Dynamo), clients send writes to multiple replicas directly. Given N replicas, a write quorum W, and a read quorum R, strict quorum overlap requires W + R > N. When W + R > N holds, at least one node in the read set is guaranteed to have the latest write.

Vector clocks or version numbers are used to detect concurrent writes when network partitions occur. Read repair and anti-entropy background processes (often using Merkle trees) synchronize stale replicas over time.

## 4. Caching & Consistency Patterns
Write-through caching updates the cache and the backing database synchronously before confirming the write, ensuring strong cache consistency at the cost of higher write latency. Write-back (write-behind) caching writes to the cache immediately and flushes to the database asynchronously, improving write throughput but risking data loss if a cache node crashes before flushing.

Cache-aside (lazy loading) places responsibility on the application: on a cache miss, the application reads from the database and populates the cache. To mitigate thundering herd problems on popular expired keys, systems use request coalescing (singleflight) or probabilistic early expiration.`
  },
  {
    filename: 'ML_Evaluation_Metrics_Guide.md',
    content: `# Machine Learning Evaluation & Grounding Guide

## 1. Classification Metrics: Precision, Recall, and F1
Precision measures the fraction of positive predictions that are actually correct: Precision = TP / (TP + FP). High precision is critical when false positives are expensive, such as spam filtering or medical treatment recommendations with severe side effects.

Recall (sensitivity) measures the fraction of actual positives that the model successfully identifies: Recall = TP / (TP + FN). High recall is essential when missing a positive case is dangerous, such as cancer screening or fraud detection.

The F1 score is the harmonic mean of precision and recall: F1 = 2 * (Precision * Recall) / (Precision + Recall). Unlike the arithmetic mean, the harmonic mean penalizes extreme imbalances between precision and recall.

## 2. Calibration, ROC-AUC, and PR-AUC
ROC-AUC plots the True Positive Rate against the False Positive Rate across all classification thresholds. However, on heavily imbalanced datasets (for example, 1% positive class), ROC-AUC can look overly optimistic because True Negatives dominate the False Positive Rate denominator. Precision-Recall AUC (PR-AUC) is preferred for imbalanced datasets because it focuses directly on minority-class performance.

## 3. Retrieval-Augmented Generation (RAG) Evaluation
RAG pipelines are evaluated across two stages: retrieval quality and generation faithfulness. Retrieval quality uses Recall@K, Mean Reciprocal Rank (MRR), and Normalized Discounted Cumulative Gain (NDCG).

Generation evaluation checks two core properties: Faithfulness (whether every claim in the answer is grounded in the retrieved context without hallucination) and Answer Relevance (whether the response actually addresses the user's question). Adding a similarity threshold guardrail prevents the generator from guessing when retrieved chunks have low relevance.`
  }
];
