package io.kafbat.ui.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import io.kafbat.ui.config.ApprovalProperties;
import io.kafbat.ui.config.ClustersProperties;
import io.kafbat.ui.mapper.DynamicConfigMapper;
import io.kafbat.ui.model.ApplicationConfigDTO;
import io.kafbat.ui.model.ApplicationConfigPropertiesDTO;
import io.kafbat.ui.model.ApplicationConfigPropertiesKafkaDTO;
import io.kafbat.ui.model.RestartRequestDTO;
import io.kafbat.ui.service.ApplicationInfoService;
import io.kafbat.ui.service.KafkaClusterFactory;
import io.kafbat.ui.service.audit.AuditService;
import io.kafbat.ui.service.rbac.AccessControlService;
import io.kafbat.ui.util.ApplicationRestarter;
import io.kafbat.ui.util.DynamicConfigOperations;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

class ApplicationConfigControllerUnitTest {

  @Test
  void restartWithConfigPreservesApprovalAndUnmappedKafkaProperties() {
    ApprovalProperties clusterApproval = ApprovalProperties.builder()
        .enabled(true)
        .approverRoles(List.of("Architect", "Admin", "QA"))
        .build();

    ClustersProperties.Cluster existingCluster = new ClustersProperties.Cluster();
    existingCluster.setName("local-cluster");
    existingCluster.setBootstrapServers("kafka-1:9092");
    existingCluster.setApproval(clusterApproval);

    ApprovalProperties topApproval = ApprovalProperties.builder()
        .enabled(true)
        .requireTopicCreation(true)
        .approverRoles(List.of("Architect", "Admin"))
        .build();

    ClustersProperties existingKafka = new ClustersProperties();
    existingKafka.setApproval(topApproval);
    existingKafka.setClusters(List.of(existingCluster));

    DynamicConfigOperations dynamicOps = mock(DynamicConfigOperations.class);
    when(dynamicOps.getCurrentProperties()).thenReturn(
        DynamicConfigOperations.PropertiesStructure.builder()
            .kafka(existingKafka)
            .build()
    );

    ClustersProperties.Cluster updatedCluster = new ClustersProperties.Cluster();
    updatedCluster.setName("local-cluster");
    updatedCluster.setBootstrapServers("kafka-1:9092,kafka-2:9092");

    ClustersProperties updatedKafka = new ClustersProperties();
    updatedKafka.setClusters(List.of(updatedCluster));

    ApplicationConfigPropertiesDTO propsDto = new ApplicationConfigPropertiesDTO()
        .kafka(new ApplicationConfigPropertiesKafkaDTO());
    DynamicConfigMapper mapper = mock(DynamicConfigMapper.class);
    when(mapper.fromDto(propsDto)).thenReturn(
        DynamicConfigOperations.PropertiesStructure.builder()
            .kafka(updatedKafka)
            .build()
    );

    AccessControlService acs = mock(AccessControlService.class);
    when(acs.validateAccess(any())).thenReturn(Mono.empty());

    ApplicationRestarter restarter = mock(ApplicationRestarter.class);
    KafkaClusterFactory clusterFactory = mock(KafkaClusterFactory.class);
    ApplicationInfoService infoService = mock(ApplicationInfoService.class);
    ApplicationConfigController controller = new ApplicationConfigController(
        dynamicOps, restarter, clusterFactory, infoService, mapper
    );
    controller.setAccessControlService(acs);
    controller.setAuditService(mock(AuditService.class));
    controller.setApprovalProperties(topApproval);

    RestartRequestDTO requestDto = new RestartRequestDTO()
        .config(new ApplicationConfigDTO().properties(propsDto));
    StepVerifier.create(controller.restartWithConfig(Mono.just(requestDto), mock(ServerWebExchange.class)))
        .assertNext(resp -> assertThat(resp.getStatusCode().is2xxSuccessful()).isTrue())
        .verifyComplete();

    ArgumentCaptor<DynamicConfigOperations.PropertiesStructure> persistedCaptor =
        ArgumentCaptor.forClass(DynamicConfigOperations.PropertiesStructure.class);
    verify(dynamicOps).persist(persistedCaptor.capture());
    verify(restarter).requestRestart();

    ClustersProperties persistedKafka = persistedCaptor.getValue().getKafka();
    assertThat(persistedKafka.getApproval()).isEqualTo(topApproval);
    assertThat(persistedKafka.getClusters()).hasSize(1);
    assertThat(persistedKafka.getClusters().getFirst().getApproval()).isEqualTo(clusterApproval);
  }
}
