package io.kafbat.ui.controller;

import io.kafbat.ui.config.ApprovalProperties;
import io.kafbat.ui.config.ClustersProperties;
import io.kafbat.ui.model.approval.ApprovalRequest;
import io.kafbat.ui.model.approval.ApprovalSettingsDto;
import io.kafbat.ui.model.approval.ApprovalStatus;
import io.kafbat.ui.model.approval.ApprovalTargetType;
import io.kafbat.ui.model.rbac.AccessContext;
import io.kafbat.ui.service.approval.ApprovalService;
import io.kafbat.ui.service.rbac.AccessControlService;
import io.kafbat.ui.util.DynamicConfigOperations;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;

@RestController
@RequiredArgsConstructor
@Slf4j
public class ApprovalController extends AbstractController {

  private final ApprovalService approvalService;
  private final ApprovalProperties approvalProperties;
  private DynamicConfigOperations dynamicConfigOperations;
  private ClustersProperties clustersProperties;

  @Autowired(required = false)
  public void setDynamicConfigOperations(DynamicConfigOperations dynamicConfigOperations) {
    this.dynamicConfigOperations = dynamicConfigOperations;
  }

  @Autowired(required = false)
  public void setClustersProperties(ClustersProperties clustersProperties) {
    this.clustersProperties = clustersProperties;
  }

  @GetMapping("/api/clusters/{clusterName}/approvals")
  public Mono<ResponseEntity<List<ApprovalRequest>>> getApprovals(
      @PathVariable String clusterName,
      @RequestParam(required = false) ApprovalStatus status,
      @RequestParam(required = false) ApprovalTargetType type
  ) {
    getCluster(clusterName);
    return getRequiredAuthenticatedUser()
        .flatMap(user -> {
          if (!approvalService.canAccessApprovals(clusterName, user)) {
            return Mono.error(new AccessDeniedException("User is not authorized to view approval requests"));
          }
          return approvalService.getRequests(clusterName, status, type)
              .map(approvalService::sanitizeForDisplay)
              .collectList()
              .map(ResponseEntity::ok);
        });
  }

  @GetMapping("/api/clusters/{clusterName}/approvals/{id}")
  public Mono<ResponseEntity<ApprovalRequest>> getApproval(
      @PathVariable String clusterName,
      @PathVariable String id
  ) {
    getCluster(clusterName);
    return getRequiredAuthenticatedUser()
        .flatMap(user -> {
          if (!approvalService.canAccessApprovals(clusterName, user)) {
            return Mono.error(new AccessDeniedException("User is not authorized to view approval requests"));
          }
          return approvalService.getRequest(clusterName, id)
              .map(approvalService::sanitizeForDisplay)
              .map(ResponseEntity::ok);
        });
  }

  @PostMapping("/api/clusters/{clusterName}/approvals/{id}/approve")
  public Mono<ResponseEntity<ApprovalRequest>> approve(
      @PathVariable String clusterName,
      @PathVariable String id
  ) {
    var cluster = getCluster(clusterName);
    return getRequiredAuthenticatedUser()
        .flatMap(user -> approvalService.approveRequest(cluster, id, user))
        .map(approvalService::sanitizeForDisplay)
        .map(ResponseEntity::ok);
  }

  @PostMapping("/api/clusters/{clusterName}/approvals/{id}/reject")
  public Mono<ResponseEntity<ApprovalRequest>> reject(
      @PathVariable String clusterName,
      @PathVariable String id,
      @RequestBody(required = false) Map<String, String> body
  ) {
    var cluster = getCluster(clusterName);
    String reason = body != null ? body.get("reason") : null;
    return getRequiredAuthenticatedUser()
        .flatMap(user -> approvalService.rejectRequest(cluster, id, user, reason))
        .map(approvalService::sanitizeForDisplay)
        .map(ResponseEntity::ok);
  }

  @GetMapping("/api/clusters/{clusterName}/approvals/permissions")
  public Mono<ResponseEntity<Map<String, Object>>> getPermissions(@PathVariable String clusterName) {
    getCluster(clusterName);
    return AccessControlService.getUser()
        .map(user -> {
          Map<String, Object> perms = new HashMap<>();
          perms.put("username", user.principal());
          perms.put("roles", user.groups() != null ? user.groups() : List.of());
          perms.put("canApprove", approvalService.isApprover(clusterName, user));
          perms.put("canViewApprovals", approvalService.canAccessApprovals(clusterName, user));
          perms.put("canManageWorkflowSettings", approvalService.canManageWorkflowSettings(clusterName, user));
          return ResponseEntity.ok(perms);
        })
        .switchIfEmpty(Mono.defer(() -> {
          if (accessControlService == null || !accessControlService.isRbacEnabled()) {
            Map<String, Object> perms = new HashMap<>();
            perms.put("username", "system");
            perms.put("roles", List.of("Architect"));
            perms.put("canApprove", true);
            perms.put("canViewApprovals", true);
            perms.put("canManageWorkflowSettings", true);
            return Mono.just(ResponseEntity.ok(perms));
          }
          Map<String, Object> perms = new HashMap<>();
          perms.put("username", "");
          perms.put("roles", List.of());
          perms.put("canApprove", false);
          perms.put("canViewApprovals", false);
          perms.put("canManageWorkflowSettings", false);
          return Mono.just(ResponseEntity.ok(perms));
        }));
  }

  @DeleteMapping("/api/clusters/{clusterName}/approvals/{id}")
  public Mono<ResponseEntity<Void>> deleteApproval(
      @PathVariable String clusterName,
      @PathVariable String id
  ) {
    var cluster = getCluster(clusterName);
    return getRequiredAuthenticatedUser()
        .flatMap(user -> approvalService.deleteRequest(cluster, id, user))
        .thenReturn(ResponseEntity.noContent().build());
  }

  @GetMapping("/api/clusters/{clusterName}/approval-settings")
  public Mono<ResponseEntity<ApprovalSettingsDto>> getClusterApprovalSettings(
      @PathVariable String clusterName
  ) {
    getCluster(clusterName);
    return getRequiredAuthenticatedUser()
        .flatMap(user -> {
          if (!approvalService.canManageWorkflowSettings(clusterName, user)) {
            return Mono.error(new AccessDeniedException("User is not authorized to view approval settings"));
          }
          var props = approvalService.getApprovalProperties(clusterName);
          return Mono.just(ResponseEntity.ok(ApprovalSettingsDto.fromProperties(props)));
        });
  }

  @PutMapping("/api/clusters/{clusterName}/approval-settings")
  public Mono<ResponseEntity<ApprovalSettingsDto>> updateClusterApprovalSettings(
      @PathVariable String clusterName,
      @RequestBody ApprovalSettingsDto newSettings
  ) {
    var cluster = getCluster(clusterName);
    return getRequiredAuthenticatedUser()
        .flatMap(user -> {
          if (!approvalService.canManageWorkflowSettings(clusterName, user)) {
            return Mono.error(new AccessDeniedException("User is not authorized to modify approval settings"));
          }
          if (newSettings == null) {
            var props = approvalService.getApprovalProperties(clusterName);
            return Mono.just(ResponseEntity.ok(ApprovalSettingsDto.fromProperties(props)));
          }
          var props = cluster.getOriginalProperties().getApproval();
          if (props == null) {
            props = approvalProperties.toBuilder().build();
            cluster.getOriginalProperties().setApproval(props);
          }
          newSettings.applyTo(props);
          var dto = ApprovalSettingsDto.fromProperties(props);
          return Mono.fromRunnable(() -> {
            approvalService.ensureClusterInitialized(cluster);
            persistDynamicConfigIfEnabled();
            if (auditService != null) {
              auditService.sendAuditRecord(
                  AccessContext.builder()
                      .cluster(clusterName)
                      .operationName("updateClusterApprovalSettings")
                      .build(),
                  user
              );
            }
          })
              .subscribeOn(Schedulers.boundedElastic())
              .thenReturn(ResponseEntity.ok(dto));
        });
  }

  @GetMapping("/api/admin/approval-settings")
  public Mono<ResponseEntity<ApprovalSettingsDto>> getApprovalSettings(
      @RequestParam(required = false) String clusterName
  ) {
    if (clusterName != null && !clusterName.isBlank()) {
      return getClusterApprovalSettings(clusterName);
    }
    return getRequiredAuthenticatedUser()
        .flatMap(user -> {
          if (!approvalService.canManageWorkflowSettings(user)) {
            return Mono.error(new AccessDeniedException("User is not authorized to view approval settings"));
          }
          return Mono.just(ResponseEntity.ok(ApprovalSettingsDto.fromProperties(approvalProperties)));
        });
  }

  public Mono<ResponseEntity<ApprovalSettingsDto>> getApprovalSettings() {
    return getApprovalSettings((String) null);
  }

  @PutMapping("/api/admin/approval-settings")
  public Mono<ResponseEntity<ApprovalSettingsDto>> updateApprovalSettings(
      @RequestParam(required = false) String clusterName,
      @RequestBody ApprovalSettingsDto newSettings
  ) {
    if (clusterName != null && !clusterName.isBlank()) {
      return updateClusterApprovalSettings(clusterName, newSettings);
    }
    return getRequiredAuthenticatedUser()
        .flatMap(user -> {
          if (!approvalService.canManageWorkflowSettings(user)) {
            return Mono.error(new AccessDeniedException("User is not authorized to modify approval settings"));
          }
          if (newSettings != null) {
            newSettings.applyTo(approvalProperties);
            if (clustersProperties != null) {
              clustersProperties.setApproval(approvalProperties);
            }
            return Mono.fromRunnable(this::persistDynamicConfigIfEnabled)
                .subscribeOn(Schedulers.boundedElastic())
                .thenReturn(ResponseEntity.ok(ApprovalSettingsDto.fromProperties(approvalProperties)));
          }
          return Mono.just(ResponseEntity.ok(ApprovalSettingsDto.fromProperties(approvalProperties)));
        });
  }

  public Mono<ResponseEntity<ApprovalSettingsDto>> updateApprovalSettings(ApprovalSettingsDto newSettings) {
    return updateApprovalSettings(null, newSettings);
  }

  private void persistDynamicConfigIfEnabled() {
    if (dynamicConfigOperations != null && dynamicConfigOperations.dynamicConfigEnabled()) {
      try {
        dynamicConfigOperations.persist(dynamicConfigOperations.getCurrentProperties());
      } catch (Exception ex) {
        log.warn("Unable to persist updated approval settings to dynamic config file", ex);
      }
    }
  }
}
